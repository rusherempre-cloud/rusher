# Rusher Chatbot Backend (Express + LowDB)

Backend plug-and-play para servir el chatbot multiempresa (tenants). **Sin dependencias nativas**.

## 🚀 Inicio rápido
```bash
# 1) Descomprime y entra en la carpeta
npm install
cp .env.example .env   # cambia ADMIN_KEY y (opcional) SMTP_*
npm start
```

Servidor en `http://localhost:3000`

## 🔐 CORS
Por defecto, `.env` viene con `CORS_ANY=1` (solo para pruebas). En producción:
- Quita `CORS_ANY` y añade `domain_allowlist` por tenant (dominios permitidos).

## 🧩 Endpoints principales
- `POST /api/chat?tenant=TENANT_ID` → conversación (reglas ES/EN/FR básicas)
- `POST /api/reservations` → guardar reservas `{ tenantId, name, people, date, time, ... }`
- `POST /api/leads` → guardar leads `{ tenantId, name, email, phone }`
- `GET  /api/content/:tenantId` → contenidos públicos (horario, dirección, menú)

## 🛠️ Admin
- `POST /api/admin/tenant` (X-Admin-Key) → crear/actualizar tenant
- `GET  /api/admin/tenants` (X-Admin-Key) → listar tenants
- `POST /api/admin/purge-chats` (X-Admin-Key) → borrar chats antiguos (`days`)

### Ejemplo crear tenant
```bash
curl -X POST http://localhost:3000/api/admin/tenant \\
  -H "Content-Type: application/json" \\
  -H "X-Admin-Key: changeme_admin_key" \\
  -d '{
    "tenantId":"rest-costa-sitges",
    "name":"Restaurante Costa",
    "domain_allowlist":["https://restaurantecosta.com","https://www.restaurantecosta.com"],
    "languages":["es","en"],
    "fallback":"¿Reserva, menú u horario?",
    "faq":{"hours":"L–D 12:00–23:00","address":"Carrer Major 12, Sitges","menu_url":"https://restaurantecosta.com/menu"},
    "reservation_settings":{"notify_email":"reservas@restaurantecosta.com"}
  }'
```

## ✉️ Emails (opcional)
Configura SMTP en `.env` para notificar nuevas reservas (Nodemailer). Si no configuras SMTP, simplemente no se envían emails.

## 🔌 Conectar con el widget
En tu web estática (o en `chat.html`):
```html
<script>
  window.RUSHER_TENANT = "rest-costa-sitges";
  window.RUSHER_API_BASE = "http://localhost:3000"; // o https://tu-dominio.com
</script>
<script src="assets/rusher-widget.js"></script>
```

## 🗂 Datos
Todo se guarda en `db.json` (LowDB). Ideal para empezar y hacer demos. Cuando escale, migra a SQLite/Postgres.

— Rusher
