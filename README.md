# Mensajero WebRTC en contenedores Docker

Laboratorio de Sistemas Distribuidos · Universidad Tecnológica de Pereira
Estudiante: Jhon Felipe Loaiza Restrepo · Docente: Felipe Gutiérrez Isaza

> **Estado: Fase 3.** Dos nodos en contenedores Docker se comunican por nombre. Cada uno sirve una interfaz web con chat, videollamada (audio y video, silenciar/apagar) y envío de archivos por `RTCDataChannel`, verificados con SHA-256.

El diseño completo y las fuentes están en el informe de investigación: [`docs/Informe_Investigacion.pdf`](docs/Informe_Investigacion.pdf). Los diagramas UML (PlantUML) están en [`docs/uml/`](docs/uml/). El documento final (manual técnico, manual de usuario y explicación del proyecto) está en [`docs/Documento_Final.pdf`](docs/Documento_Final.pdf).

**Video de demostración (máximo 5 min):https://youtu.be/YbHdWAqhhIY .

## Requisitos

- Windows con **Docker Desktop** en ejecución (incluye Docker Compose v2).
- Opcional, para probar con `wscat` desde Windows: Node.js (`npx wscat`). No es necesario: el contenedor ya trae un cliente de consola.

## Ejecutar

```powershell
docker compose up --build
```

Esto construye la imagen una vez y levanta los dos nodos. Para detener y limpiar:

```powershell
docker compose down
```

## Puertos

| Servicio | Puerto en el contenedor | Puerto en Windows | Uso |
|---|---|---|---|
| `node-a` | 3000 | **8081** | HTTP (`/health`, `/api/users`) y WebSocket (`/ws`) |
| `node-b` | 3000 | **8082** | igual |

El enlace entre nodos (`ws://node-b:3000/peer`) usa el puerto 3000 **dentro** de la red Docker `mensajero-net`; no se publica. Si 8081 u 8082 están ocupados, cambia el número de la izquierda en `docker-compose.yml`.

## Cómo se encuentran los nodos

`node-a` abre el enlace hacia `ws://node-b:3000/peer`. El nombre `node-b` es el del servicio de Compose, que el DNS interno de Docker resuelve dentro de la red `mensajero-net` (bridge definida por el usuario). No hay ninguna IP escrita en el código.

## Probar este avance (sin interfaz)

Los usuarios se identifican como `nombre@nodo` (por ejemplo `ana@node-a`).

### 1. Los dos nodos están vivos y enlazados

```powershell
curl.exe http://localhost:8081/health
curl.exe http://localhost:8082/health
```

Cada respuesta debe mostrar `"peers":["node-b"]` (en el nodo A) y `"peers":["node-a"]` (en el nodo B).

### 2. Se resuelven por nombre

```powershell
docker compose exec node-a wget -qO- http://node-b:3000/health
```

### 3. Intercambio de mensajes desde la consola

Abre **dos terminales** de PowerShell en la carpeta del proyecto.

Terminal 1:

```powershell
docker compose exec node-a node client.js ana ws://localhost:3000/ws
```

Terminal 2:

```powershell
docker compose exec node-b node client.js beto ws://localhost:3000/ws
```

En la terminal 1 escribe:

```
/msg beto@node-b hola desde el nodo A
```

`beto` lo recibe en la terminal 2. Responde desde allí con `/msg ana@node-a hola desde el nodo B`. Otros comandos: `/users` (lista de conectados) y `/quit`.

### 4. Lo mismo con `wscat` 

```powershell
npx wscat -c ws://localhost:8081/ws
```

y luego, pegando cada línea:

```json
{"type":"join","name":"ana"}
{"type":"chat","to":"beto@node-b","data":{"text":"hola"}}
```

### 5. Ver los logs de ambos nodos

```powershell
docker compose logs -f
```

Un mensaje de `ana@node-a` a `beto@node-b` deja estas líneas (cada una lleva la hora delante):

```
node-a  | [node-a] reenvío   chat ana@node-a → beto@node-b (por enlace con node-b)
node-b  | [node-b] entrega   chat ana@node-a → beto@node-b (llegó por enlace con node-a)
```

### 6. Quién está conectado (HTTP)

```powershell
curl.exe http://localhost:8081/api/users
```

### Prueba automática (sin Docker)

Con Node.js instalado: `cd server`, `npm install` y `npm test`. Levanta dos nodos como procesos locales y comprueba el reenvío de mensajes entre ellos.

## Probar la interfaz web (Fase 3)

Con `docker compose up --build` corriendo, abre **dos ventanas o perfiles distintos** del navegador (no dos pestañas del mismo perfil, porque comparten el mismo permiso de cámara y a veces la confunden):

- Ventana 1: `http://localhost:8081`
- Ventana 2 (perfil distinto, o un navegador diferente, o una ventana de incógnito): `http://localhost:8082`

Las dos son `http://localhost`, así que cuentan como **contexto seguro** para `getUserMedia` y no hace falta HTTPS ni certificados para esta prueba en el mismo equipo. (Si más adelante quieres probar desde dos computadores distintos, hace falta HTTPS; no está armado en esta fase porque el laboratorio no lo exige para la demostración básica.)

1. En la ventana 1, escribe un nombre (por ejemplo `ana`) y pulsa **Conectar**.
2. En la ventana 2, escribe otro nombre (por ejemplo `beto`) y pulsa **Conectar**.
3. En cada ventana, en el campo de arriba a la derecha escribe el **usuario remoto** completo (`beto@node-b` en la ventana 1, `ana@node-a` en la ventana 2) y pulsa **Fijar**. El punto se pone verde cuando el otro ya está conectado.
4. Escribe en el chat y pulsa **Enviar**: el mensaje aparece en la otra ventana (viaja por el WebSocket de señalización, sin necesitar llamada).
5. Pulsa **Llamar** en una ventana. En la otra aparece el aviso de llamada entrante con **Contestar** o **Rechazar**. Al contestar, el navegador pide permiso de cámara y micrófono en ambos lados.
6. Con la llamada en **Conectado**, prueba **Silenciar micrófono** y **Apagar cámara** en cualquiera de los dos lados.
7. Pulsa **Adjuntar archivo** (se habilita solo durante la llamada) y elige un archivo de prueba de **20 MB o más**. La barra de progreso avanza en el emisor y en el receptor; al terminar, el receptor ve «Integridad verificada (SHA-256)» y un enlace para descargar (o, si es imagen, audio o video, una vista previa).
8. Pulsa **Colgar**: las dos ventanas vuelven a «En espera».

**Para provocar los errores que pide el laboratorio:**
- *Permiso de cámara negado:* al llamar, cuando el navegador pida permiso, pulsa «Bloquear». Aparece un aviso rojo explicando el problema.
- *El otro extremo se desconecta:* con la llamada activa, cierra la ventana del otro usuario o detén su contenedor (`docker compose stop node-b`); la que queda abierta muestra que la llamada terminó.
- *Archivo interrumpido:* empieza a enviar un archivo grande y, antes de que termine, pulsa **Colgar** o cierra la otra ventana; el emisor muestra el error en la tarjeta del archivo.

Esto se probó automáticamente con dos navegadores (cámara y micrófono simulados) antes de entregarte el código: conexión, presencia, chat antes y durante la llamada, video en los dos sentidos, silenciar/apagar, transferencia de un archivo con verificación de hash, colgar y el aviso de permiso denegado. Falta que tú lo repitas en tu Docker Desktop con una cámara real y, si quieres, con un archivo de 20 MB de verdad.

## Mensajes (JSON)

Formato común: `{ "v":1, "type":"...", "id":"...", "from":"ana@node-a", "to":"beto@node-b", "ts":1763312000000, "data":{...} }`

| `type` | Quién lo envía | Qué hace |
|---|---|---|
| `join` | cliente | `{"type":"join","name":"ana"}`: se registra y recibe `welcome` |
| `chat` | cliente | mensaje de texto a `to`, en `data.text` |
| `offer`, `answer`, `candidate`, `hangup` | cliente | señalización WebRTC dirigida a `to`: inicio y fin de la llamada e intercambio de candidatos ICE |
| `users` | cliente | pide la lista de usuarios conectados |
| `presence` | nodo | un usuario se conectó o se desconectó |
| `error` | nodo | `data.code` y `data.message` (`user_offline`, `name_taken`, `node_unreachable`…) |

El servidor fija `from` con la identidad real del emisor; el cliente no puede suplantarla.

## Estructura

```
.
├── docker-compose.yml     dos nodos y la red mensajero-net
├── server/
│   ├── Dockerfile         imagen única para ambos nodos
│   ├── server.js          HTTP + WebSocket /ws (clientes) y /peer (otros nodos)
│   ├── client.js          cliente de consola para las pruebas
│   ├── public/            interfaz web (chat, videollamada, archivos)
│   │   ├── index.html
│   │   ├── styles.css
│   │   └── js/
│   │       ├── signaling.js    cliente WebSocket (envuelve el protocolo del servidor)
│   │       ├── call.js         RTCPeerConnection, estados, getUserMedia, mute/cámara
│   │       ├── filetransfer.js envío/recepción por RTCDataChannel, fragmentos y SHA-256
│   │       └── app.js          wiring de la interfaz (punto de entrada)
│   └── test/e2e.js       prueba automática local (sin interfaz, sin Docker)
├── docs/
│   ├── Informe_Investigacion.pdf
│   └── uml/               fuentes PlantUML
└── BITACORA.md
```

## Problemas conocidos

- El enlace entre nodos lo abre solo `node-a` (por eso solo `node-a` tiene `PEER_URL`). Con más nodos habría que decidir quién abre cada enlace.
- Los mensajes no se guardan: si el destinatario no está conectado, el emisor recibe `user_offline`.
- Si `node-b` se cae, `node-a` reintenta el enlace con espera creciente (1, 2, 4, 8 y 10 s) y lo restablece solo.
- Solo hay una llamada a la vez por usuario; si llamas mientras ya estás en otra, se rechaza con `hangup`.
- La transferencia de archivos solo funciona con una llamada **conectada**: el canal `RTCDataChannel` viaja junto con la conexión de audio y video, así que si cuelgas, el canal se cierra. No hay reanudación: si se interrumpe, hay que reenviar el archivo completo.
- `crypto.subtle.digest()` carga el archivo entero en memoria para calcular el SHA-256 (no admite flujo continuo); es razonable para los tamaños que pide el laboratorio, pero no para archivos de varios gigabytes.
- No hay STUN/TURN propio configurado (se usa un STUN público solo como referencia); en la misma red o el mismo equipo no hace falta, y no se necesita para la demostración básica.
- Sin HTTPS entre dos equipos distintos, `getUserMedia` solo funciona en `localhost`; para probar desde dos computadores habría que añadir un proxy HTTPS (ver Bloque D.1 del informe), que no está armado en esta fase.
