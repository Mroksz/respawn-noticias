# RESPAWN — Avisos por correo de «Me interesa»

Sistema **preparado pero aún no activo**: no envía correos hasta conectar
Resend y los secretos. «Me interesa» sigue retirado de la UI del sitio;
se reactiva cuando los avisos estén funcionando, para no prometer algo
que todavía no llega.

## Qué hace `send-alerts.mjs`

1. Lee de Firestore `users/{uid}` el correo y los `interests` de cada
   usuario (los que ya se guardan al iniciar sesión con Google).
   Salta a quien tenga `emailAlerts: false` o `unsubscribed: true`.
2. Trae los mismos feeds RSS del sitio (Gaming, Cine, Redes, Mundo,
   Política, Deportes) y se queda con noticias de las últimas 24 h.
3. Busca coincidencias: el tema como categoría o como palabra clave en
   titular/resumen (sin importar acentos).
4. Evita duplicados con la colección **`alertLog`** de Firestore: un
   documento por usuario+enlace ya enviado. Solo se marca como enviado
   si Resend aceptó el correo.
5. Envía **un resumen por usuario** (máx. 5 noticias) con titular,
   fuente y enlace al reportaje oficial, más enlace para dejar de recibir.

Modo prueba (no envía nada):

```bash
cd alerts && npm install
node send-alerts.mjs --dry-run
```

Sin claves, el dry-run trae los titulares, avisa que falta configuración
y termina sin enviar. Con claves, imprime exactamente qué recibiría
cada usuario.

## Pasos para Jaret

### 1. Cuenta y dominio en Resend
1. Crear cuenta gratis en https://resend.com (plan free: 3,000 correos/mes).
2. En **Domains → Add Domain**, agregar `soymr.fun`.
3. Resend mostrará registros DNS (DKIM, SPF y MX de retorno). Copiarlos
   tal cual en **Hostinger → hPanel → Dominios → soymr.fun → DNS**,
   sin borrar los registros actuales (el CNAME de `respawn` y los de Vercel).
4. Esperar a que Resend marque el dominio como **Verified** (minutos a horas).
5. Crear buzón o reenvío para `avisos@soymr.fun` en Hostinger, para
   recibir las bajas que lleguen por el enlace del correo.

### 2. API key de Resend (secreto)
1. En Resend → **API Keys → Create**, permiso de solo envío.
2. Guardarla **solo** como secreto, nunca en el repo ni por chat:
   - GitHub: repo `respawn-noticias` → Settings → Secrets and variables
     → Actions → New secret → nombre `RESEND_API_KEY`.
   - O como variable de entorno donde corra el script.

### 3. Firebase sin clave privada (Workload Identity Federation)
Ya **no** hay que generar ni pegar el JSON de clave privada. En GitHub
Actions, el workflow se autentica en Google Cloud con **Workload
Identity Federation (WIF)**: GitHub emite un token OIDC de corta vida,
Google lo intercambia por acceso a una cuenta de servicio y
`google-auth-library` toma el access token de esas credenciales (ADC, archivo `external_account`) y el script habla con Firestore por REST; `firebase-admin` no se usa porque su ADC rechaza ese formato.

Configuración (una sola vez, en Google Cloud + GitHub):
1. En Google Cloud (proyecto `respawn-6c32d`): crear un *Workload
   Identity Pool* y un proveedor OIDC para GitHub
   (`https://token.actions.githubusercontent.com`), limitado al repo
   `Mroksz/respawn-noticias`.
2. Crear/usar una cuenta de servicio con acceso a Firestore y darle al
   pool permiso `roles/iam.workloadIdentityUser` sobre ella.
3. En GitHub → repo `respawn-noticias` → Settings → Secrets and
   variables → Actions → **Variables** (no secretos, no son sensibles):
   - `WIF_PROVIDER`: `projects/<número>/locations/global/workloadIdentityPools/<pool>/providers/<proveedor>`
   - `WIF_SERVICE_ACCOUNT`: correo de la cuenta de servicio.
4. El workflow ya trae `permissions: id-token: write` y el paso
   `google-github-actions/auth@v2`; si las variables aún no existen, ese
   paso se salta y el dry-run manual sigue funcionando sin enviar.

Respaldo opcional: si existiera el secreto `FIREBASE_SERVICE_ACCOUNT`
(JSON), el script lo usa como antes; pero no es necesario ni
recomendado.

### 4. Reglas de Firestore adicionales
Agregar a las reglas actuales (la cuenta de servicio las salta, pero
ningún visitante debe poder leer ni escribir `alertLog`):

```
match /alertLog/{docId} {
  allow read, write: if false;
}
```

Las de `users/{userId}` (solo el propio usuario) y `leaderboard`
(lectura pública) quedan como están.

### 5. Programación: dos opciones
- **GitHub Actions (gratis, recomendada para empezar):** ya está
  `.github/workflows/respawn-alerts.yml`, desactivado por defecto.
  Primero correrlo a mano con *dry run* activado desde la pestaña
  Actions; cuando se vea bien, descomentar el bloque `schedule`
  (ej. 2 veces al día) y listo.
- **Firebase Scheduled Functions:** requiere plan **Blaze** (pago por
  uso, pide tarjeta; a este volumen serían centavos). Solo conviene si
  RESPAWN crece mucho.

### 6. Activar de verdad
1. Correr el workflow a mano sin dry-run y revisar que llegue el correo
   (y que no caiga en spam).
2. Reactivar «Me interesa» en la UI del sitio y actualizar el texto
   para anunciar los avisos por correo.
3. Descomentar el `schedule` del workflow.

## Correos protegidos

El correo de cada usuario **no se guarda en Firestore** en ninguna forma
recuperable: en `users/{uid}` solo vive `emailHash` (SHA-256). Al enviar,
el motor consulta el correo por uid en Firebase Auth (Identity Toolkit
`accounts:lookup`), para lo que la cuenta de servicio `respawn-alerts`
necesita el rol **Firebase Authentication Admin** además del de Firestore.
Los logs siempre enmascaran el correo. Si un documento viejo aún trae
`email` o `emailEnc`, el motor los borra al leerlo.

## Variables de entorno

| Variable | Para qué |
|---|---|
| `RESEND_API_KEY` | Clave de envío de Resend (secreto) |
| `WIF_PROVIDER` / `WIF_SERVICE_ACCOUNT` | Variables del repo para WIF (no sensibles); el workflow las usa para ADC |
| `FIREBASE_SERVICE_ACCOUNT` | Opcional/respaldo: JSON de cuenta de servicio (secreto). Ya no necesario |
| `RESPAWN_FROM` | Remitente, ej. `RESPAWN <avisos@soymr.fun>` |
| `RESPAWN_UNSUBSCRIBE_EMAIL` | Correo que recibe las bajas |
| `ALERT_MAX_PER_USER` | Máx. noticias por correo (def. 5) |
| `ALERT_MAX_AGE_HOURS` | Antigüedad máxima de noticias (def. 24) |

## Bajas
El enlace «Dejar de recibir avisos» abre un correo a
`RESPAWN_UNSUBSCRIBE_EMAIL`. Al recibir una baja, poner
`unsubscribed: true` en el documento `users/{uid}` de esa persona
en Firestore. Más adelante se puede automatizar con una página de baja.
