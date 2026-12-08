# Canales: WhatsApp, Messenger e Instagram

Un negocio puede atender por los tres canales a la vez. Todos comparten la bandeja, el asistente, las aprobaciones y las citas; cada conversación muestra por qué red escribe el cliente.

## Cómo llegan los mensajes

Los tres usan **la misma aplicación de Meta, el mismo webhook y la misma firma** (`/webhooks/whatsapp`, X-Hub-Signature-256). El campo `object` del aviso dice de qué red es (`whatsapp_business_account`, `page`, `instagram`); la página o cuenta que lo recibió identifica al negocio.

En el panel de tu app de Meta, en **Webhooks**, configura la **misma URL y el mismo token de verificación** para los productos *Page* (campos `messages`, `messaging_postbacks`) e *Instagram* (campo `messages`).

## Cómo se conectan los negocios

**WhatsApp:** pegando identificador de número, de cuenta y clave permanente (Ajustes → WhatsApp). Ver `BILLING.md`.

**Messenger e Instagram:** *Ajustes → Messenger e Instagram → Continuar con Facebook* (solo dueño):
1. El dueño inicia sesión con Facebook y acepta los permisos.
2. Elegimos su página y, si la tiene vinculada, su cuenta profesional de Instagram.
3. Se suscribe la página a nuestro webhook y se guarda el **token de la página, cifrado**. Nunca se pide ni se muestra una contraseña ni un token.

Seguridad del flujo: el `state` va firmado y ligado al usuario y negocio (anti-CSRF, caduca en 10 min); el secreto de la app viaja solo en el cuerpo de la petición a Meta; las páginas con sus tokens esperan la elección en una cookie **cifrada** de 10 minutos que el navegador no puede leer; una página no puede estar conectada en dos negocios.

### Variables (.env)
| Variable | Para qué |
|---|---|
| `META_APP_ID` | Identificador de la app (para el inicio de sesión con Facebook). |
| `META_APP_SECRET` | Ya existente: firma del webhook y canje del código. |
| `PUBLIC_BASE_URL` | Dirección pública del panel. |

En la app de Meta agrega, en **Inicio de sesión con Facebook → URI de redireccionamiento OAuth válidos**: `https://TU-DOMINIO/api/channel/facebook/callback`.

## Cómo se comporta el asistente

- **Cliente sin teléfono:** en Messenger e Instagram el cliente se identifica por un id propio de la red. El asistente **pide su número de WhatsApp antes de agendar** (los recordatorios de cita salen por WhatsApp). Si ese número ya es de otro cliente **no se fusionan** historiales: se escala a una persona.
- **Formato:** sin marcas de WhatsApp (`*negrita*`); textos largos se parten (Messenger 2000 caracteres, Instagram 1000).
- **Ventana:** 24 horas desde el último mensaje del cliente, igual que WhatsApp. No hay plantillas fuera de WhatsApp.
- **Ubicación:** se envía como texto con el enlace del mapa.

## Límites actuales (honestos)

- **Revisión de la app de Meta:** con la app en modo desarrollo solo funciona con páginas y cuentas de personas con rol en la app (tú y tus probadores). Para clientes reales hay que pasar la **revisión** de los permisos `pages_messaging`, `pages_manage_metadata` e `instagram_manage_messages` (y verificar el negocio). Es un trámite de Meta que tarda días.
- No se envían ni se leen **estados de entrega/lectura** de Messenger e Instagram: el mensaje queda "enviado".
- **Notas de voz (WhatsApp):** el asistente las **transcribe** antes de contestar. El worker baja el audio con el token del canal (máximo 8 MB), lo pasa a texto en español y el asistente lo recibe como «[Nota de voz transcrita] …»; la transcripción se guarda en el mensaje y se ve en la bandeja. Como puede tener errores, el asistente confirma nombres, fechas, horas y cantidades antes de agendar o tomar un pedido. Si no se puede transcribir (servicio sin saldo o caído, formato no soportado como AMR, archivo muy grande), el audio se guarda y el asistente pide al cliente que lo escriba. Servicios de voz a texto: **Groq** (cupo gratuito; con `GROQ_API_KEY`) u **OpenRouter** (de pago: exige al menos 0.50 USD de saldo; `TRANSCRIPTION_MODEL`, por defecto `openai/whisper-large-v3-turbo`). En negocios de salud solo se usa OpenRouter con «no retener datos». El costo de OpenRouter queda en el consumo del negocio (tipo «transcription»). `TRANSCRIPTION_MODEL=off` lo apaga; en modo gratuito (`LLM_MODE=free`) OpenRouter no se usa salvo que se indique un modelo. Messenger e Instagram: los audios no se transcriben.
- Las **imágenes** y los **archivos** que manda el cliente se guardan, pero el asistente **no los procesa** todavía; los adjuntos no soportados (historias, reels) llegan como aviso de texto.
- No existe la etiqueta de agente humano (extender la ventana a 7 días): requiere permiso adicional de Meta.
- No probado con Meta real: la conexión y el envío se verificaron con un Meta simulado en pruebas automáticas.

## Dónde recibe los mensajes (webhook)

El panel ya recibe los avisos de Meta en **`/api/webhooks/whatsapp`** (WhatsApp, Messenger e Instagram). Una sola dirección pública sirve para todo: en la app de Meta, para los productos **WhatsApp**, **Messenger** (*Page*) e **Instagram**, usa la URL `https://TU-DOMINIO/api/webhooks/whatsapp` y el mismo token de verificación (`WHATSAPP_VERIFY_TOKEN`).

La ruta solo valida la firma, identifica al negocio y **encola**; la IA y el envío los hace el worker (`pnpm wa:worker`), que debe estar corriendo. El servidor de webhook propio del worker (`/webhooks/whatsapp`, puerto 3001) sigue existiendo para pruebas locales, pero ya no hace falta exponerlo.

## Coexistencia: el dueño sigue usando la app WhatsApp Business en su celular

Con la **coexistencia** de Meta, el mismo número funciona a la vez en la app WhatsApp Business del celular y en la API (donde contesta Jovia).

**Qué hace Jovia hoy (verificado solo con pruebas automáticas, no con Meta real):**
- Recibe el campo de webhook `smb_message_echoes`: lo que el dueño escribe desde el celular.
- Lo guarda en la conversación como mensaje de una persona (`sender = human`, estado `sent`), con el wamid de Meta para no duplicarlo.
- La conversación pasa a manos humanas: el asistente **deja de contestar** a ese cliente y los borradores pendientes se descartan. No gasta IA ni cuenta contra el tope de mensajes por hora.
- El asistente retoma cuando se la devuelven desde el panel, o cuando el cliente vuelve a escribir y el equipo lleva `humanResumeHours` (4 por defecto) sin escribirle.

**Cómo se conecta (Configuración → WhatsApp → «Conectar con el QR de Meta»):** el dueño (solo él) pulsa el botón, se abre la ventana del *registro integrado* de Meta (Embedded Signup, `featureType: whatsapp_business_app_onboarding`) y escanea un QR con su app WhatsApp Business. El navegador recibe de Meta un código y los identificadores del número; el servidor (`POST /api/channel/embedded`) **canjea el código por la clave del negocio** con el secreto de la app y conecta igual que la conexión manual (comprueba el número con Meta, suscribe la cuenta, guarda la clave **cifrada**). La bitácora anota `channel.embedded_signup`, nunca el código ni la clave. Si el servidor no tiene `META_WHATSAPP_CONFIG_ID`, el botón no aparece y queda la conexión manual. El SDK de Facebook solo se carga (y la política de seguridad solo lo permite) en **Configuración**.

**Versión del registro integrado:** las versiones 2 y 3 se retiraron el 15 de octubre de 2026; sin `version` Meta sirve la **v4** («por ahora») y existe la **v5** (20 de octubre de 2026). Jovia usa lo que Meta documenta para v4: `config_id`, `response_type: code`, `override_default_response_type` y `extras: { setup: {}, featureType: "whatsapp_business_app_onboarding", sessionInfoVersion: "3" }`. En v5 el aviso de la ventana cambia: trae `messaging_account_ids` en lugar de `waba_id` y la coexistencia viene activada por defecto; **si Meta cambia el valor por omisión a v5, hay que adaptar `embedded-signup.ts` y `whatsapp-signup.ts`** (hoy sin `waba_id` la conexión se rechaza como incompleta).

**Sincronización de las primeras 24 horas (coexistencia):** Meta exige pedir, dentro de las 24 horas de conectar, la sincronización de contactos e historial; si no, hay que desconectar al cliente y repetir el registro. Al conectar, Jovia confirma con Meta que el número quedó en la app WhatsApp Business (`is_on_biz_app`) y pide **una vez** cada sincronización (`POST /{número}/smb_app_data` con `sync_type` `smb_app_state_sync` y `history`; cada una solo se puede pedir una vez). Los `request_id` se guardan en el canal. Si Meta rechaza alguna, el número queda conectado y el panel avisa que hay que desconectar y volver a conectar. Los datos que Meta envía después (campos `smb_app_state_sync` e `history`) hoy se **reciben y se ignoran**.

**Errores de la ventana:** Meta avisa `WA_EMBEDDED_SIGNUP` con `event: ERROR` y un mensaje; Jovia lo muestra. Cerrar la ventana en la última pantalla cuenta como éxito, no como cancelación.

**Lo que falta para usarlo en producción (todo en Meta, ver pasos abajo):**
1. En la app de Meta, suscribir el webhook de WhatsApp a **`smb_message_echoes`**, **`smb_app_state_sync`**, **`history`** y **`account_update`** (además de `messages`). Meta pide suscribir los cuatro para coexistencia. Requisitos de Meta: app WhatsApp Business 2.24.17 o superior, la app como **Proveedor de tecnología**, acceso avanzado a `whatsapp_business_management` y `whatsapp_business_messaging`, y haber pedido la sincronización de las 24 horas.
2. Crear la configuración de **Facebook Login for Business** para WhatsApp Embedded Signup y poner su identificador en `META_WHATSAPP_CONFIG_ID` (web). Agregar `www.jovia.mx` en los dominios permitidos del SDK de JavaScript.
3. Confirmar con Meta que la coexistencia está disponible en México y probarla con un número real. **El flujo se probó solo con un Meta simulado**: la ventana de Meta, el QR y los avisos `WA_EMBEDDED_SIGNUP` no se han visto con Meta real.

**Pendiente (no implementado):** guardar el historial (`history`, hasta ~180 días) y los contactos (`smb_app_state_sync`) que Meta sincroniza al conectar. Hoy se piden (para cumplir el plazo de 24 horas) pero no se guardan. Un número con coexistencia comparte 20 mensajes por segundo entre la app y la API, y los grupos no se sincronizan.

**Bloqueo conocido (diciembre de 2026):** con la app de Renova Capital sin verificar y sin ser Proveedor de tecnología, Meta muestra «no puede registrar clientes en este momento» al abrir la ventana. No es un error de Jovia: hay que verificar el negocio, registrarse como Proveedor de tecnología y pedir el acceso avanzado (Revisión de la app). Meta indica contactar a su soporte con el Session ID de la ventana.

**Avisos para el dueño:**
- Debe **apagar el mensaje de bienvenida y el de ausencia** de la app WhatsApp Business: se envían desde la app, llegan como eco y pausarían al asistente en cada cliente nuevo.
- Debe abrir la app en el celular al menos cada ~13 días o Meta desactiva la coexistencia.
