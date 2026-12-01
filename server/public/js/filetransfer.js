/**
 * Transferencia de archivos por RTCDataChannel (ver docs/uml/secuencia_archivo.puml).
 * El canal "file" es fiable y ordenado. Mensajes de control en JSON (texto);
 * el contenido del archivo va en fragmentos binarios (ArrayBuffer) de 16 KiB.
 * El emisor controla el búfer con bufferedAmount/bufferedamountlow para no saturar el canal.
 */
const CHUNK_SIZE = 16 * 1024;        // RFC 8831: 16 KiB sin intercalado SCTP
const HIGH_WATER = 1 * 1024 * 1024;  // pausar el envío si el búfer supera 1 MiB
const LOW_WATER = 256 * 1024;        // reanudar cuando baje de 256 KiB

async function sha256Hex(buffer) {
  const hash = await crypto.subtle.digest('SHA-256', buffer);
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export class FileTransfer extends EventTarget {
  constructor(dataChannel) {
    super();
    this.dc = dataChannel;
    this.dc.bufferedAmountLowThreshold = LOW_WATER;
    this.incoming = null; // transferencia entrante en curso
    this.sending = false;
    this.dc.addEventListener('message', e => this._onMessage(e.data));
  }

  // ───────────── Envío ─────────────
  async sendFile(file) {
    if (this.sending) return this.dispatchEvent(new CustomEvent('error', { detail: 'Ya hay un envío en curso.' }));
    if (this.dc.readyState !== 'open') return this.dispatchEvent(new CustomEvent('error', { detail: 'El canal de archivos no está abierto.' }));
    this.sending = true;
    const id = crypto.randomUUID();
    try {
      const buffer = await file.arrayBuffer();
      const sha256 = await sha256Hex(buffer);
      const chunks = Math.ceil(buffer.byteLength / CHUNK_SIZE) || 1;
      this.dc.send(JSON.stringify({ kind: 'meta', id, name: file.name, size: buffer.byteLength, mime: file.type || 'application/octet-stream', chunks, sha256 }));
      this.dispatchEvent(new CustomEvent('sendStart', { detail: { id, name: file.name, size: buffer.byteLength } }));

      for (let i = 0; i < chunks; i++) {
        if (this.dc.readyState !== 'open') throw new Error('El canal se cerró durante el envío.');
        if (this.dc.bufferedAmount > HIGH_WATER) await this._waitForLow();
        const start = i * CHUNK_SIZE;
        this.dc.send(buffer.slice(start, start + CHUNK_SIZE));
        this.dispatchEvent(new CustomEvent('sendProgress', { detail: { id, sent: Math.min(start + CHUNK_SIZE, buffer.byteLength), total: buffer.byteLength } }));
      }
      this.dc.send(JSON.stringify({ kind: 'eof', id }));
    } catch (err) {
      this.dispatchEvent(new CustomEvent('sendError', { detail: { id, message: err.message } }));
    } finally {
      this.sending = false;
    }
  }

  _waitForLow() {
    return new Promise(resolve => {
      const onLow = () => { this.dc.removeEventListener('bufferedamountlow', onLow); resolve(); };
      this.dc.addEventListener('bufferedamountlow', onLow);
    });
  }

  // ───────────── Recepción ─────────────
  async _onMessage(data) {
    if (typeof data === 'string') {
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      if (msg.kind === 'meta') {
        this.incoming = { ...msg, received: 0, parts: [] };
        this.dispatchEvent(new CustomEvent('receiveStart', { detail: { id: msg.id, name: msg.name, size: msg.size, mime: msg.mime } }));
      } else if (msg.kind === 'eof') {
        await this._finishReceive();
      } else if (msg.kind === 'ack') {
        this.dispatchEvent(new CustomEvent('ack', { detail: msg }));
      }
      return;
    }
    // Fragmento binario (ArrayBuffer o Blob, según el navegador)
    if (!this.incoming) return;
    const buf = data instanceof Blob ? await data.arrayBuffer() : data;
    this.incoming.parts.push(buf);
    this.incoming.received += buf.byteLength;
    this.dispatchEvent(new CustomEvent('receiveProgress', { detail: { id: this.incoming.id, received: this.incoming.received, total: this.incoming.size } }));
  }

  async _finishReceive() {
    const info = this.incoming;
    this.incoming = null;
    if (!info) return;
    const blob = new Blob(info.parts, { type: info.mime });
    const buffer = await blob.arrayBuffer();
    const sha256 = await sha256Hex(buffer);
    const ok = sha256 === info.sha256 && buffer.byteLength === info.size;
    this.dc.send(JSON.stringify({ kind: 'ack', id: info.id, ok }));
    if (ok) this.dispatchEvent(new CustomEvent('receiveComplete', { detail: { id: info.id, name: info.name, mime: info.mime, blob } }));
    else this.dispatchEvent(new CustomEvent('receiveError', { detail: { id: info.id, name: info.name, message: 'El archivo llegó dañado (no coincide el SHA-256).' } }));
  }
}
