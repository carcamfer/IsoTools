# ERP Central — conectores de la plataforma ORCA

> **Cambio de modelo.** Las Tools ya **no** se conectan al ERP, al PLC ni a ningún
> sistema externo. La Plataforma Central tiene los conectores; cada conector lee
> el sistema externo, traduce el dato al **Industrial Event Standard (IES)** y lo
> entrega a **Industrial Events**. Desde ahí el **Communication Router**
> (`communication-rules.json`) decide qué Tool(s) reciben cada evento.
>
> ```
> ERP / PLC  →  Conector  →  Industrial Events  →  Communication Router  →  Tool(s)
> ```
>
> Los equipos de Tools solo se ocupan de **consumir y publicar eventos**.

---

## 1. Las dos piezas

| Pieza | Dónde corre | Qué hace | Archivo |
|---|---|---|---|
| **ERP Edge Gateway** | En la planta, junto al ERP (Windows + Firebird) | Expone el ERP en **solo lectura** por HTTP | `app.py` + `requirements.txt` |
| **Conector ERP** | En la Plataforma Central (este repo, Railway) | Sondea el gateway, mapea al estándar IES y publica | `src/connectors/` + `src/data/connectors/*.json` |

Se parten en dos porque el ERP vive **dentro** de la planta y la plataforma vive
en la nube: el gateway es la única pieza que toca la base del ERP, y solo hace
`SELECT`. Ninguna Tool ve nunca ni Firebird, ni las tablas, ni las credenciales.

### «¿Y si mi Tool necesita consultar el ERP?»

No lo consulta: **lee el dato que la plataforma ya tiene**. Es la diferencia
entre *preguntar* y *estar suscrito*, y es deliberada.

El conector sondea el ERP cada ciclo y publica lo que encuentra. Cuando tu Tool
necesita el inventario, se lo pide a la plataforma —no al ERP— con el mismo
`GET /api/v1/events` que ya usa para todo lo demás:

```bash
GET /api/v1/events/latest?types=ERP_DATA_SYNCED               # último estado conocido
GET /api/v1/events?since_seq=120&types=ERP_STOCK_BELOW_MINIMUM # lo nuevo desde tu cursor
```

Por qué así y no una consulta en vivo al ERP:

- **La planta se cae y tu Tool sigue funcionando** con el último estado conocido.
  Con una consulta en vivo, cada caída del ERP es una caída de todas las Tools.
- **El ERP no se ahoga.** Da igual que haya 3 Tools o 30: el conector sondea una
  vez y todas leen de la plataforma.
- **Queda evidencia ISO.** Cada dato que entró está en el log de eventos con su
  timestamp y su cadena causal. Una consulta en vivo no deja rastro.

El precio es que el dato tiene hasta un ciclo de antigüedad (60 s por defecto,
ajustable por conector). Si un caso de uso necesita más frescura, la respuesta es
**bajar `intervalMs` de ese pull o agregar un `emit`**, no abrir un camino
directo al ERP.

---

## 2. Levantarlo en local (sin ERP real, en 3 minutos)

El gateway trae **modo MOCK** con datos simulados: sirve para desarrollar y
demostrar toda la cadena sin Firebird y sin Windows.

```bash
# 1) Gateway edge simulado (terminal 1)
pip install -r requirements-mock.txt          # solo Flask (en la planta: requirements.txt)
ERP_MOCK=1 ERP_API_KEY=demo-key ERP_GATEWAY_PORT=5000 python3 app.py
#    …o con Docker, sin instalar nada:
#    docker compose --profile erp up -d erp-gateway

# 2) Plataforma central con el conector activo (terminal 2)
CONNECTORS_ENABLED=true \
ERP_GATEWAY_URL=http://localhost:5000 \
ERP_GATEWAY_KEY=demo-key \
npm run dev

# 3) Un ciclo a mano, sin esperar al planificador
ERP_GATEWAY_URL=http://localhost:5000 ERP_GATEWAY_KEY=demo-key npm run erp:sync
```

Comprobación rápida:

```bash
curl -H "x-api-key: $API_KEY" localhost:3000/api/v1/connectors
curl -H "x-api-key: $API_KEY" "localhost:3000/api/v1/events?since_seq=0&types=ERP_STOCK_BELOW_MINIMUM"
```

---

## 3. El gateway edge (`app.py`)

Recursos que expone (todos `GET`, todos protegidos con `X-API-Key` si defines
`ERP_API_KEY`):

| Ruta | Cursor incremental | Parámetros |
|---|---|---|
| `/health`, `/ready` | — | sin auth, para el orquestador |
| `/api/catalogo` | — | descubrimiento de recursos |
| `/api/inventario` | — | `limit`, `almacen` |
| `/api/ventas` | `DOCTO_VE_ID` | `limit`, `fecha`, `desde_id` |
| `/api/compras` | `DOCTO_CM_ID` | `limit`, `fecha`, `desde_id` |
| `/api/articulos` | `ARTICULO_ID` | `limit`, `desde_id` |
| `/api/ventas/cierre` | — | `dias` (devuelve **una** fila) |
| `/api/ventas/devoluciones` | `DOCTO_VE_ID` | `limit`, `desde_id` (una fila por **partida**) |
| `/api/pedidos/sin-surtir` | — | `limit` |

Variables (se definen en la máquina del ERP, nunca en el código):

```bash
ERP_MOCK=0                 # 1 = datos simulados
ERP_API_KEY=<secreto>      # la misma que ERP_GATEWAY_KEY en la plataforma
ERP_GATEWAY_PORT=5000
ERP_TYPE=microsip
ERP_PLANT_ID=plant_01
ERP_MAX_ROWS=500           # tope duro de filas por respuesta
FB_HOST=localhost
FB_PORT=3050
FB_DATABASE=C:\Microsip Datos\AGTE.FDB
FB_USER=SYSDBA
FB_PASSWORD=<secreto>
FB_CHARSET=WIN1252
```

> `/api/compras` consulta `DOCTOS_CM`. Verifica ese nombre contra tu base de
> Microsip antes de habilitar el pull correspondiente (viene `enabled: false`).

### Puesta en marcha en la máquina del ERP (Windows)

```bat
git pull                              :: o copia app.py y requirements.txt
pip install -r requirements.txt

:: Variables de esta consola. Los defaults son los de Microsip, así que si el
:: ERP es el de siempre basta con ERP_API_KEY y FB_PASSWORD.
set ERP_API_KEY=<cadena larga aleatoria>
set FB_PASSWORD=<password de SYSDBA>
set ERP_GATEWAY_PORT=5000

python app.py
```

Comprueba **en la propia máquina** antes de salir por el túnel:

```bat
curl http://localhost:5000/health     :: responde el proceso
curl http://localhost:5000/ready      :: ademas consulta Firebird de verdad
```

`/ready` es la prueba que importa: si devuelve `not_ready`, el problema es la
conexión al ERP (ruta del `.FDB`, password, puerto 3050), no el túnel.

**Que sobreviva a los reinicios.** `cloudflared` ya quedó como servicio de
Windows, pero el gateway no: si se reinicia el servidor y nadie vuelve a
ejecutar `python app.py`, el túnel sigue arriba y **devuelve 502 en silencio**.
Déjalo como servicio con [NSSM](https://nssm.cc/) —
`nssm install orca-erp-gateway` — o como tarea del Programador de tareas con
disparador *"Al iniciar el equipo"*. Ahí mismo se definen las variables de
entorno, que es más seguro que dejarlas en una consola.

**Si `/health` devuelve 404** a través del túnel, la máquina está corriendo una
versión vieja de `app.py`: la respuesta es la página de error de Flask, o sea que
el túnel sí llegó al gateway pero esa ruta no existe en ese código. Actualiza el
archivo y reinicia el proceso.

### Publicarlo hacia la nube — Cloudflare Tunnel

Railway **no puede entrar** a la red de la planta. La solución adoptada es un
túnel de Cloudflare: `cloudflared` corre en la máquina del ERP y abre la conexión
**hacia afuera**, así que no se publica ningún puerto de entrada ni se toca el
firewall perimetral. La planta solo necesita salida por 443.

```
Railway ──HTTPS──► erp-planta1.orcalabs.mx ──► red Cloudflare
                                                     ▲
                                     conexión saliente│ (la abre la planta)
                                          cloudflared ─┘ → http://localhost:5000 (app.py)
```

#### Paso 0 — el DNS de `orcalabs.mx` tiene que estar en Cloudflare

El dominio está registrado en **GoDaddy**, y el túnel necesita crear un registro
`CNAME` hacia `<TUNNEL-ID>.cfargotunnel.com`, que **solo existe dentro de
Cloudflare**. No se puede crear desde el panel de GoDaddy.

La solución no es transferir el dominio: **el registro se queda en GoDaddy** y
solo se mueve el **DNS** (gratis, plan Free).

1. En `dash.cloudflare.com` → **Add a domain** → `orcalabs.mx` → plan **Free**.
2. Cloudflare escanea los registros actuales. **Revísalos uno por uno antes de
   continuar**: al cambiar los nameservers, todo lo que no esté en esta lista
   deja de resolver. Ojo especialmente con los **MX** si ya tienes correo en el
   dominio — si faltan, el correo se cae.
3. Cloudflare te da dos nameservers (`algo.ns.cloudflare.com`).
4. En GoDaddy: *Mis productos → el dominio → **Nameservers** → Change →
   "I'll use my own nameservers"* → pega los dos de Cloudflare.
5. Espera a que el dominio aparezca **Active** en Cloudflare (suele ser menos de
   una hora, el máximo teórico son 24).

#### Paso 1 — crear el túnel (desde el dashboard, recomendado)

Es el camino más simple en Windows: un solo comando en la planta, y el registro
DNS lo crea Cloudflare por ti.

1. *Zero Trust → **Networks → Tunnels** → Create a tunnel → **Cloudflared***.
2. Nómbralo `erp-planta1`. Cloudflare te muestra un comando de instalación para
   Windows con un token largo — **ejecútalo en la máquina del ERP** como
   administrador. Eso instala `cloudflared` como **servicio de Windows**, así que
   arranca solo tras un reinicio.
3. En **Public Hostnames → Add a public hostname**:
   - Subdomain: `erp-planta1` · Domain: `orcalabs.mx`
   - Type: `HTTP` · URL: `localhost:5000`  ← donde escucha `app.py`
4. El túnel debe aparecer **HEALTHY** y el `CNAME` se crea solo.

Ventaja extra: la configuración vive en el dashboard, así que cambiar el puerto o
agregar otro hostname no obliga a volver a entrar a la máquina de la planta.

<details>
<summary>Alternativa: túnel administrado por archivo (CLI)</summary>

```powershell
winget install --id Cloudflare.cloudflared

cloudflared tunnel login                       # abre el navegador, elige orcalabs.mx
cloudflared tunnel create erp-planta1          # anota el TUNNEL-ID que imprime
cloudflared tunnel route dns erp-planta1 erp-planta1.orcalabs.mx
```

`C:\Users\<usuario>\.cloudflared\config.yml`:

```yaml
tunnel: erp-planta1
credentials-file: C:\Users\<usuario>\.cloudflared\<TUNNEL-ID>.json

ingress:
  - hostname: erp-planta1.orcalabs.mx
    service: http://localhost:5000     # aquí escucha app.py
  - service: http_status:404
```

```powershell
cloudflared service install    # queda como servicio de Windows: sobrevive al reinicio
```
</details>

#### Paso 2 — proteger el túnel con Cloudflare Access

Sin esto el hostname queda **público en internet**. Primero el token, luego la
aplicación que lo exige:

1. *Zero Trust → **Access → Service Auth → Create Service Token***. Nómbralo
   `isotools-connector`. Guarda el **Client ID** (termina en `.access`) y el
   **Client Secret** — el secreto se muestra **una sola vez**.
2. *Zero Trust → **Access → Applications** → Add an application → **Self-hosted***.
   Subdomain `erp-planta1`, domain `orcalabs.mx`.
3. En la policy: acción **Service Auth**, e *Include → Service Token →
   `isotools-connector`*.

Dos trampas frecuentes:

- **No uses "Allow"**: exige un login interactivo y el conector no es una
  persona. Tiene que ser **Service Auth**.
- **No uses "Bypass"**: eso deja la aplicación abierta a cualquiera.

#### Paso 3 — variables en Railway

```bash
CONNECTORS_ENABLED=true
ERP_GATEWAY_URL=https://erp-planta1.orcalabs.mx
ERP_GATEWAY_KEY=<la misma que ERP_API_KEY en la planta>
CF_ACCESS_CLIENT_ID=<client id del service token>
CF_ACCESS_CLIENT_SECRET=<client secret del service token>
```

El conector manda esas dos cabeceras solo si las variables existen, así que el
mismo JSON sirve con o sin Access (en local, sin ellas, no estorban).

#### Paso 4 — comprobar desde fuera de la planta

```bash
curl -H "CF-Access-Client-Id: $CF_ACCESS_CLIENT_ID" \
     -H "CF-Access-Client-Secret: $CF_ACCESS_CLIENT_SECRET" \
     https://erp-planta1.orcalabs.mx/health
# {"status":"ok","service":"orca-erp-edge-gateway","mode":"firebird",...}
```

El mismo `curl` **sin** las cabeceras debe responder **403** con la página de
bloqueo de Cloudflare Access (la que muestra `Ray ID` y `App AUD`). Ese 403 es la
señal de que el ERP quedó protegido — no es un error. Con una policy de solo
**Service Auth** no hay login interactivo, así que Access deniega de una vez en
lugar de mandar a una pantalla de inicio de sesión.

Si sin cabeceras responde el **JSON**, la policy no está aplicada y el ERP está
expuesto a internet.

Si **con** las cabeceras también da 403, el diagnóstico está en
*Zero Trust → **Logs → Access***: ahí aparece la petición con el motivo del
rechazo y la policy que se evaluó (búscala por el `Ray ID` de la página de
bloqueo). Las causas habituales:

- El **Client ID** va incompleto: es el valor entero, incluido el sufijo `.access`.
- El **Client Secret** no es el correcto. Solo se muestra al crearlo; si se
  perdió, hay que generar un token nuevo.
- La policy no tiene *Include → Service Token*, o apunta a otro token.
- La acción de la policy no es **Service Auth**.
- **Hay otra aplicación de Access que gana**: si existe una para `orcalabs.mx` o
  `*.orcalabs.mx`, puede estar atendiendo el hostname antes que la de
  `erp-planta1`. El campo `App AUD` de la página de bloqueo dice **qué**
  aplicación denegó: compáralo con el *Application Audience (AUD)* que aparece en
  el Overview de cada app.
- El token expiró (los service tokens tienen duración; se ve en *Access →
  Service Auth*).

**Tres capas de defensa**, y ninguna sustituye a la otra:

1. Cloudflare Access — solo quien tiene el service token llega al túnel.
2. `ERP_API_KEY` — el gateway rechaza lo que no traiga la key.
3. El gateway **solo hace SELECT** — aunque alguien pase las dos anteriores, no
   puede escribir en el ERP.

**Más de una planta:** un túnel por planta (`erp-planta2.orcalabs.mx`) y un JSON
de conector por planta, cada uno con su `asset.plant_id` y su propia variable de
URL. El resto de la plataforma no cambia.

**Alternativas** (documentadas por si cambia el escenario): Tailscale, metiendo
la máquina del ERP y el contenedor de Railway en la misma tailnet; o invertir la
dirección — correr el conector *dentro* de la planta con
`CONNECTORS_PUBLISH_MODE=http`, `CENTRAL_API_URL` y `CENTRAL_API_KEY`, de modo que
el tráfico sea solo de salida y no haga falta túnel. Esta última impide para
siempre cualquier consulta al ERP iniciada desde la nube.

## 4. El conector central

Un conector se declara en **JSON** — agregar otro ERP, un MES o una pasarela de
PLCs **no requiere escribir código**, solo otro archivo en `src/data/connectors/`.

```jsonc
{
  "id": "erp_microsip",
  "enabled": true,
  "intervalMs": 60000,                       // cada cuánto sondea
  "module": { "id": "erp_connector", "version": "1.0.0" },
  "source": {
    "type": "http",
    "baseUrlEnv": "ERP_GATEWAY_URL",         // la URL vive en el entorno, no aquí
    "apiKeyEnv": "ERP_GATEWAY_KEY",
    "apiKeyHeader": "X-API-Key",
    "headers": {                             // service token de Cloudflare Access;
      "CF-Access-Client-Id": "$env.CF_ACCESS_CLIENT_ID",        // si la variable no
      "CF-Access-Client-Secret": "$env.CF_ACCESS_CLIENT_SECRET" // existe, se omite
    }
  },
  "asset": { "asset_id": "erp-microsip-01", "asset_type": "erp", "plant_id": "plant_01" },
  "params": { "erpType": "microsip", "warehouseId": "ALM-01", "minStock": 10 },
  "pulls": [{
    "id": "inventario",
    "path": "/api/inventario",
    "query": { "limit": 200 },
    "cursor": { "param": "desde_id", "field": "DOCTO_VE_ID", "type": "number" },
    "fields": { "skuId": "CLAVE", "quantity": "EXISTENCIA" },   // ERP -> negocio
    "emits": [
      { "mode": "summary", "event": { "type": "ERP_DATA_SYNCED", "category": "productivity", "severity": "low" },
        "data": { "recordsSynced": "$count", "syncTimestamp": "$now" } },
      { "mode": "rows", "when": "$row.quantity <= $params.minStock", "key": "$row.skuId",
        "event": { "type": "ERP_STOCK_BELOW_MINIMUM", "category": "productivity", "severity": "medium" },
        "data": { "skuId": "$row.skuId", "quantity": "$row.quantity" } }
    ]
  }]
}
```

**Modos de emisión**

- `summary`: **un** evento agregado por ciclo (resumen de la sincronización).
  Con `skipIfEmpty: false` se emite aunque no haya filas.
- `rows`: **un** evento por fila que cumpla `when`. Requiere `key`: es la clave de
  negocio que hace idempotente la publicación.

**Plantillas** (dentro de `data`, `key`, `when`, `severity`):

| Token | Valor |
|---|---|
| `$row.<campo>` | valor ya mapeado por `fields` |
| `$raw.<COLUMNA>` | valor crudo tal como vino del ERP |
| `$params.<x>` | parámetro del conector o del pull |
| `$count` | filas leídas en el ciclo |
| `$now` | timestamp ISO del ciclo |
| `$cursor` | cursor con el que se leyó |

`when` acepta la misma gramática que los `triggerCondition` del bus
(`always`, `AND`, `OR`, `IN [..]`, `== != >= <= > <`), con la diferencia de que
**ambos lados** pueden ser plantillas.

### Idempotencia y cursores — por qué no se duplican eventos

- El `event_id` es **determinista**: `sha1(conector | pull | emit | clave)`. Si el
  mismo renglón del ERP se lee dos veces (reintento, redeploy, cursor reiniciado),
  la ingesta lo marca `duplicate` y **no** vuelve a disparar el router.
- El cursor de cada pull se guarda en la tabla `connector_state`, así que un
  redeploy de Railway **no** relee el ERP entero.
- Si un ciclo falla, el cursor **se conserva** (un error de red no obliga a
  reprocesar) y el conector aplica *backoff* exponencial hasta
  `CONNECTORS_MAX_BACKOFF_MS`.
- Un pull que falla no cancela a los demás.

### Variables de la plataforma

```bash
CONNECTORS_ENABLED=true
CONNECTORS_INTERVAL_MS=60000
CONNECTORS_PUBLISH_MODE=inprocess   # o "http" si el conector corre aparte
ERP_GATEWAY_URL=https://erp-planta1.orcalabs.mx
ERP_GATEWAY_KEY=<secreto>
CF_ACCESS_CLIENT_ID=<service token de Cloudflare Access>
CF_ACCESS_CLIENT_SECRET=<service token de Cloudflare Access>
# solo para CONNECTORS_PUBLISH_MODE=http
CENTRAL_API_URL=https://<plataforma>.up.railway.app
CENTRAL_API_KEY=<api key con scope events:write>
```

---

## 5. API de administración

| Método y ruta | Scope | Para qué |
|---|---|---|
| `GET /api/v1/connectors` | `events:read` | Estado de todos los conectores, cursores y último ciclo |
| `GET /api/v1/connectors/:id` | `events:read` | Detalle de uno |
| `POST /api/v1/connectors/:id/run` | `events:write` | Forzar un ciclo ahora |
| `POST /api/v1/connectors/:id/run?dry_run=true` | `events:write` | Ver los eventos que **se publicarían**, sin publicarlos |
| `POST /api/v1/connectors/:id/reset?pull=ventas` | `events:write` | Reiniciar el cursor (seguro: lo ya publicado sale como duplicado) |

`dry_run` es la forma de depurar un mapeo nuevo sin ensuciar el log de evidencia.

---

## 6. Eventos que publica hoy el conector `erp_microsip`

| Evento | Cuándo | `data` |
|---|---|---|
| `ERP_DATA_SYNCED` | Un resumen por ciclo de inventario | `erpType`, `warehouseId`, `recordsSynced`, `syncTimestamp`, `errors`, `tables[]` |
| `ERP_STOCK_BELOW_MINIMUM` | Artículo con existencia ≤ `minStock` | `skuId`, `articuloId`, `nombre`, `quantity`, `minStock`, `warehouseId`, `alert` |
| `ERP_SALES_ORDER_REGISTERED` | Documento de venta nuevo | `orderId`, `folio`, `date`, `documentType`, `amount`, `status` |
| `ERP_PURCHASE_ORDER_REGISTERED` | Documento de compra nuevo (pull deshabilitado por defecto) | `orderId`, `folio`, `date`, `amount`, `status` |

Y los **cuatro eventos con destinatario real**, que son los que mueven tools
desplegadas hoy (las demás entradas de `tools.json` que suenan a ERP están en
estado `planned`: no tienen handler ni despliegue):

| Evento | Cuándo | Destino y regla |
|---|---|---|
| `ERP_SALES_PERIOD_CLOSED` | Cierre del periodo anterior, 1 por periodo | `compare_planned_vs_actual` · `rule-conn-001` |
| `ERP_CUSTOMER_RETURN_REGISTERED` | Devolución de cliente, **una por partida** | `manage_nonconformances` · `rule-conn-002` |
| `ERP_ITEM_CREATED` | Alta en el catálogo de artículos | `manage_product_specs` · `rule-conn-003` |
| `ERP_SALES_ORDER_UNFULFILLABLE` | Pedido vigente con existencia ≤ 0 | `automate_followups` · `rule-conn-004` |

El `data` de cada uno está armado para satisfacer el `inputSchema.required` de
su destinatario — eso, y no otra cosa, es lo que hace que a una Tool «le sirva»
un evento. Los tres `enum` que decidieron el diseño:

- `compare_planned_vs_actual.module` no tenía `sales`; **se agregó al contrato**.
- `automate_followups.targetType` solo admite `lead|supplier|order`, así que el
  seguimiento se le da al **pedido** comprometido, no al SKU agotado.
- `manage_nonconformances.severity` usa `minor|major|critical`, que **no** es la
  escala de `event.severity` del IES. Son dos campos con dos escalas.

**El cierre va en su propio conector** (`erp-microsip-cierre.json`, cada hora)
porque `intervalMs` es por conector y no por pull. Cada hora en lugar de cada 24
a propósito: la clave de negocio es el periodo, así que el primer ciclo después
de medianoche publica y los 23 siguientes salen como duplicados. Eso lo hace
auto-reparable — un redeploy no se salta un día.

**Sin presupuesto.** Microsip no lleva presupuesto de ventas en el módulo de
Ventas, y la meta se decidió como dato de **gobernanza**: vive en `METAS` de
`src/tools/compare_planned_vs_actual.js`, versionada en git, donde el historial
dice quién la cambió y cuándo. El ERP aporta el real. Sin meta el handler
publica `status: "sin_meta"` y `deviationPercent: null` en lugar de inventar un
0 %.

**Las letras de `TIPO_DOCTO` no están verificadas.** `F`/`D`/`P` son la
convención habitual de Microsip, no un valor comprobado contra `AGTE.FDB`. Están
en variables de entorno del gateway (`ERP_TIPO_FACTURA`, `ERP_TIPO_DEVOLUCION`,
`ERP_TIPO_PEDIDO`, `ERP_ESTATUS_VIGENTE`) para que un cambio de letra no obligue
a tocar código. Confírmalas antes de confiar en los pulls que dependen de ellas:

```sql
SELECT TIPO_DOCTO, ESTATUS, COUNT(*), MIN(FECHA), MAX(FECHA), SUM(IMPORTE_NETO)
FROM DOCTOS_VE GROUP BY 1, 2 ORDER BY 3 DESC;
```

Si `'D'` no aparece, las devoluciones probablemente se manejan como notas de
crédito y el pull `devoluciones` cambia de tabla.

### Cómo lo consume una Tool

Igual que cualquier otro evento — la Tool **no sabe** que el origen fue un ERP:

```bash
# incremental por cursor (recomendado)
curl -H "x-api-key: $API_KEY" \
  "$CENTRAL/api/v1/events?since_seq=$cursor&types=ERP_STOCK_BELOW_MINIMUM"

# o directamente lo que la Tool declara consumir
curl -H "x-api-key: $API_KEY" "$CENTRAL/api/v1/events/subscriptions/get_inventory_status"
```

---

## 7. Agregar otro sistema (otro ERP, un PLC, un MES)

1. Levanta un gateway que exponga el sistema por HTTP en JSON (puede ser
   `app.py` con otras consultas, o cualquier endpoint que ya tenga el proveedor).
2. Copia `src/data/connectors/erp-microsip.json` con otro `id` y ajusta
   `source`, `asset`, `params`, `pulls` y `emits`.
3. Define sus variables (`<X>_GATEWAY_URL`, `<X>_GATEWAY_KEY`) en Railway.
4. Verifica el mapeo con `POST /api/v1/connectors/<id>/run?dry_run=true`.
5. Declara las reglas de enrutamiento en su rama `comm/…` y documenta la nota.

Si la respuesta del sistema viene envuelta (`{ "data": [...] }`), usa
`"rowsPath": "data"` en el pull.

---

## 8. Reglas de esta capa

- El gateway **solo hace SELECT**. Ninguna escritura al ERP desde aquí.
- Las credenciales del ERP viven **solo** en la máquina del ERP, como variables
  de entorno. Nunca en el repo ni en la plataforma.
- Las Tools **no consultan el ERP**, ni siquiera a través del conector: leen los
  eventos que la plataforma ya tiene (ver §1). No existe un endpoint de consulta
  en vivo al ERP, y es una decisión de diseño, no una pieza pendiente.
- El conector **nunca** llama a una Tool: publica el evento y el Communication
  Router decide. Si necesitas que una Tool nueva reciba estos datos, la respuesta
  es una **regla**, no una llamada.
- Todo evento se valida contra el estándar IES **antes** de entrar al bus: un
  conector jamás mete al log un evento fuera de contrato.

---

## 9. Conector de visión: cámara Omron → `collect_quality_measurements`

Es el mismo patrón que el ERP, con una cámara en lugar de Firebird:

```
Cámara Omron → API local en planta (solo lectura) → Cloudflare Tunnel
  → conector vision_omron → VISION_MEASUREMENT_READ
  → /events/subscriptions/collect_quality_measurements
  → evalúa contra el plan (PRODUCT_SPEC_UPDATED) → MEASUREMENTS_CAPTURED → SPC / Cpk
```

La tool **no** lee la cámara ni la API de planta. La medición viaja **dentro**
del evento (sin `data_reference` hacia la planta), por la misma razón que en §1:
si la planta se cae, SPC sigue con lo que ya entró y el log conserva la evidencia.

### Contrato de la API local (lo que planta tiene que implementar)

`scripts/visionGatewayMock.js` es la implementación de referencia.

| Ruta | Auth | Respuesta |
|---|---|---|
| `GET /health` | — | 200 si el proceso vive |
| `GET /ready` | — | 200 si puede leer su almacenamiento |
| `GET /api/measurements?desde_id=N&limit=L` | `X-API-Key` | **array plano** con `reading_id > N`, ascendente, máximo `L` (tope 500) |

`reading_id` es un **entero monotónico de ingesta**, no un timestamp: una lectura
que llega tarde con reloj atrasado igual recibe un id mayor y no se pierde.

### `VISION_MEASUREMENT_READ` (una lectura = una característica = un evento)

```json
{
  "event": { "type": "VISION_MEASUREMENT_READ", "category": "quality", "severity": "low" },
  "asset": { "asset_id": "omron-cam-01", "asset_type": "vision", "plant_id": "plant_01" },
  "data": {
    "reading_id": 1001,
    "device_id": "OMRON_001",
    "characteristic_id": "CHAR-DIAM-01",
    "value": 10.015,
    "unit": "mm",
    "status": "ok",
    "measured_at": "2026-11-27T15:04:05.000Z",
    "part_id": "PART-001",
    "lot_id": "LOT-001",
    "instrument_type_id": "VISION_OMRON_FH"
  }
}
```

- `status: "failed"` → `value: null`. El conector la publica igual (queda la evidencia); la tool la audita y no publica medición.
- `part_id` y `lot_id` son **obligatorios**. La cámara no los conoce: los adjunta la API local desde la configuración de la estación o la orden de producción. Si una lectura llega sin ellos, el conector la publica tal cual y `collect_quality_measurements` la manda a cuarentena individual.
- `instrument_type_id` es **opcional** y se **omite** (no viaja como `null`) cuando la API no lo manda.
- La traducción `Measure1/Measure2 → characteristic_id` la hace la API local, nunca la tool.
- `event_id` = hash de `vision_omron` + `mediciones` + `reading_id`: releer el mismo id sale como duplicado.

### Probarlo en local

```bash
# 1) API de la cámara simulada (terminal 1) — o: docker compose --profile vision up -d vision-gateway
VISION_API_KEY=demo-key npm run vision:mock

# 2) Ver los eventos que se publicarían, sin publicarlos
VISION_GATEWAY_URL=http://localhost:5100 VISION_GATEWAY_KEY=demo-key \
  node scripts/erpSync.js vision_omron --dry

# 3) Publicarlos de verdad y leerlos como los lee la tool
VISION_GATEWAY_URL=http://localhost:5100 VISION_GATEWAY_KEY=demo-key \
  node scripts/erpSync.js vision_omron
curl -H "x-api-key: $API_KEY" \
  "localhost:3000/api/v1/events/subscriptions/collect_quality_measurements?since_seq=0&limit=100"
```

Variables del mock para forzar casos: `VISION_MOCK_RATE_PER_MIN` (lecturas por
minuto), `VISION_MOCK_FAIL_EVERY` (1 de cada N con `status: "failed"`) y
`VISION_MOCK_INVALID_EVERY` (1 de cada N **sin** `part_id`, para probar la cuarentena).

El conector viene con `enabled: false` hasta que exista la API real en planta.
Para activarlo en Railway: `VISION_GATEWAY_URL=https://<host del túnel>`,
`VISION_GATEWAY_KEY` y el mismo service token de Cloudflare Access que el ERP. Después
se cambia `enabled` a `true`.
