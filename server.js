import express from 'express';
import bodyParser from 'body-parser';
import cors from 'cors';
import { Low } from 'lowdb';
import { JSONFile } from 'lowdb/node';
import nodemailer from 'nodemailer';
import * as fs from 'fs';
import * as path from 'path';
import dotenv from 'dotenv';
dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY || 'changeme_admin_key';

// DB
const db = new Low(new JSONFile('./db.json'), { tenants:[], chats:[], reservations:[], leads:[] });
await db.read(); db.data ||= { tenants:[], chats:[], reservations:[], leads:[] };

// CORS: if CORS_ANY=1 allow all (dev); else restrict per tenant via middleware
if (process.env.CORS_ANY === '1') {
  app.use(cors({ origin: true }));
} else {
  app.use((req,res,next)=>{
    const origin = req.headers.origin;
    const tenantId = req.query.tenant || req.headers['x-tenant'];
    const tenant = db.data.tenants.find(t => t.tenantId===tenantId);
    const list = tenant?.domain_allowlist || [];
    if (!origin || list.includes('*') || list.includes(origin.replace(/^https?:\/\//,'')) || list.includes(origin)) {
      return cors({ origin: origin||true })(req,res,next);
    }
    return res.status(403).json({ error: 'CORS blocked for origin', origin });
  });
}
app.use(bodyParser.json());

// Utils
const norm = (s='') => s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();

function intent(text=''){
  const t = norm(text);
  const isReserve = /(reserv|mesa|book|table|reserver|personas?|people|heure|hora)/.test(t);
  const isMenu    = /(menu|carta|cardapio)/.test(t);
  const isHours   = /(horario|hours?|ouvert|opening|open)/.test(t);
  const isAddress = /(direccion|address|ubicacion|location)/.test(t);
  return { isReserve, isMenu, isHours, isAddress };
}

function getTenant(tenantId){
  return db.data.tenants.find(t => t.tenantId === (tenantId||'').toString());
}

// Mailer (optional)
function makeTransport(){
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER) return null;
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT||587),
    secure: String(process.env.SMTP_SECURE||'false')==='true',
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
  });
}
const transporter = makeTransport();

// --- Public API ---

// Simple health
app.get('/api/health', (req,res)=> res.json({ ok:true }));

// List tenant public content
app.get('/api/content/:tenantId', (req,res)=>{
  const tenant = getTenant(req.params.tenantId);
  if (!tenant) return res.status(404).json({ error: 'tenant not found' });
  const { faq, languages, name } = tenant;
  res.json({ tenantId: tenant.tenantId, name, faq, languages });
});

// Chat endpoint
app.post('/api/chat', async (req,res) => {
  const tenantId = (req.query.tenant || req.body.tenant || 'demo-tenant').toString();
  const tenant = getTenant(tenantId);
  if (!tenant) return res.status(404).json({ reply: 'Negocio no configurado.' });

  const text = (req.body?.text || '').toString();
  const it = intent(text);

  let reply = tenant.fallback || '¿Reserva, menú u horario?';
  let quick = ['Reserva','Menú','Horario'];

  if (it.isMenu && tenant.faq?.menu_url) reply = `Menú: ${tenant.faq.menu_url}`;
  else if (it.isHours && tenant.faq?.hours) reply = tenant.faq.hours;
  else if (it.isAddress && tenant.faq?.address) reply = `Dirección: ${tenant.faq.address}`;
  else if (it.isReserve) reply = 'Perfecto. ¿Para cuántas personas y a qué hora?';

  db.data.chats.push({ tenantId, in: text, out: reply, ts: Date.now() });
  await db.write();
  res.json({ reply, quickReplies: quick });
});

// Leads
app.post('/api/leads', async (req,res)=>{
  const { tenantId, name, email, phone } = req.body||{};
  if (!tenantId || !email) return res.status(400).json({ error: 'faltan campos' });
  db.data.leads.push({ tenantId, name, email, phone, ts: Date.now() });
  await db.write();
  res.json({ ok:true });
});

// Reservations
app.post('/api/reservations', async (req,res)=>{
  const { tenantId, name, people, date, time, phone, email } = req.body||{};
  if (!tenantId || !name || !people || !date || !time) return res.status(400).json({ error: 'faltan campos' });
  db.data.reservations.push({ tenantId, name, people, date, time, phone, email, ts: Date.now() });
  await db.write();

  // notify by email (optional)
  const t = getTenant(tenantId);
  if (transporter && t?.reservation_settings?.notify_email) {
    try {
      await transporter.sendMail({
        from: process.env.SMTP_FROM || 'bot@rusher.ai',
        to: t.reservation_settings.notify_email,
        subject: `Nueva reserva (${tenantId})`,
        text: `Reserva:\nNombre: ${name}\nPersonas: ${people}\nFecha: ${date}\nHora: ${time}\nTel: ${phone||''}\nEmail: ${email||''}`
      });
    } catch (e) { console.error('Mail error:', e.message); }
  }

  res.json({ ok:true, message:'Reserva recibida' });
});

// --- Admin API ---
function checkAdmin(req,res,next){
  const key = (req.headers['x-admin-key'] || req.query.adminKey || '').toString();
  if (key !== ADMIN_KEY) return res.status(401).json({ error:'unauthorized' });
  next();
}

// Create/update tenant
app.post('/api/admin/tenant', checkAdmin, async (req,res)=>{
  const input = req.body||{};
  if (!input.tenantId) return res.status(400).json({ error:'tenantId requerido' });
  let t = getTenant(input.tenantId);
  if (t) Object.assign(t, input);
  else { db.data.tenants.push(input); t = input; }
  await db.write();
  res.json({ ok:true, tenant: t });
});

app.get('/api/admin/tenants', checkAdmin, (req,res)=>{
  res.json({ tenants: db.data.tenants });
});

// Purge old chats (simple maintenance)
app.post('/api/admin/purge-chats', checkAdmin, async (req,res)=>{
  const days = Number(req.body?.days || 90);
  const cutoff = Date.now() - days*24*60*60*1000;
  const before = db.data.chats.length;
  db.data.chats = db.data.chats.filter(c => c.ts >= cutoff);
  await db.write();
  res.json({ ok:true, removed: before - db.data.chats.length });
});

app.listen(PORT, ()=> console.log(`Rusher chatbot backend ready on :${PORT}`));
