/**
 * Llamada WebRTC 1 a 1: getUserMedia + RTCPeerConnection + RTCDataChannel "file".
 * Estados (ver docs/uml/estados_conexion.puml): idle, calling, incoming, connecting,
 * connected, disconnected, failed, closed.
 *
 * La señalización (offer/answer/candidate/hangup) viaja por el Signaling (WebSocket),
 * reenviada entre nodos si hace falta; los medios y el canal de datos van directo
 * entre los dos navegadores.
 */
const ICE_SERVERS = [{ urls: 'stun:stun.l.google.com:19302' }];

export class Call extends EventTarget {
  constructor(signaling) {
    super();
    this.sig = signaling;
    this.pc = null;
    this.localStream = null;
    this.dataChannel = null;
    this.peerId = null;        // con quién estamos en la llamada actual
    this.state = 'idle';
    this.pendingOffer = null;  // {from, sdp} mientras esperamos que el usuario conteste
    this.candidateQueue = [];  // candidatos llegados antes de setRemoteDescription

    signaling.addEventListener('offer', e => this._onOffer(e.detail));
    signaling.addEventListener('answer', e => this._onAnswer(e.detail));
    signaling.addEventListener('candidate', e => this._onCandidate(e.detail));
    signaling.addEventListener('hangup', e => this._onRemoteHangup(e.detail));
  }

  _setState(s) {
    this.state = s;
    this.dispatchEvent(new CustomEvent('state', { detail: s }));
  }

  _error(message) { this.dispatchEvent(new CustomEvent('error', { detail: message })); }

  // ───────────── Iniciar llamada ─────────────
  async startCall(peerId) {
    if (this.state !== 'idle') return this._error('Ya hay una llamada en curso.');
    this.peerId = peerId;
    this._setState('calling');
    try {
      this.localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
    } catch (err) {
      this._setState('idle');
      return this._error(this._mediaErrorMessage(err));
    }
    this.dispatchEvent(new CustomEvent('localStream', { detail: this.localStream }));
    this._createPeerConnection();
    this.dataChannel = this.pc.createDataChannel('file', { ordered: true });
    this._wireDataChannel();
    this.localStream.getTracks().forEach(t => this.pc.addTrack(t, this.localStream));

    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    this.sig.sendTo('offer', peerId, { sdp: this.pc.localDescription });
  }

  // ───────────── Oferta entrante ─────────────
  async _onOffer(msg) {
    if (this.state === 'calling' && msg.from < this.sig.myId) {
      // Glare (los dos llamaron a la vez): el id menor cede su propia oferta.
      this._cleanup();
    } else if (this.state !== 'idle') {
      return this.sig.sendTo('hangup', msg.from, { reason: 'ocupado' });
    }
    this.peerId = msg.from;
    this.pendingOffer = msg.data.sdp;
    this._setState('incoming');
    this.dispatchEvent(new CustomEvent('incoming', { detail: msg.from }));
  }

  async acceptCall() {
    if (this.state !== 'incoming' || !this.pendingOffer) return;
    try {
      this.localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
    } catch (err) {
      this._setState('idle');
      this.sig.sendTo('hangup', this.peerId, { reason: 'sin_camara' });
      return this._error(this._mediaErrorMessage(err));
    }
    this.dispatchEvent(new CustomEvent('localStream', { detail: this.localStream }));
    this._createPeerConnection();
    this.localStream.getTracks().forEach(t => this.pc.addTrack(t, this.localStream));

    await this.pc.setRemoteDescription(this.pendingOffer);
    for (const c of this.candidateQueue) await this.pc.addIceCandidate(c).catch(() => {});
    this.candidateQueue = [];

    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    this.sig.sendTo('answer', this.peerId, { sdp: this.pc.localDescription });
    this._setState('connecting');
  }

  rejectCall() {
    if (this.state !== 'incoming') return;
    this.sig.sendTo('hangup', this.peerId, { reason: 'rechazada' });
    this._cleanup();
  }

  async _onAnswer(msg) {
    if (this.state !== 'calling' || !this.pc) return;
    await this.pc.setRemoteDescription(msg.data.sdp);
    for (const c of this.candidateQueue) await this.pc.addIceCandidate(c).catch(() => {});
    this.candidateQueue = [];
    this._setState('connecting');
  }

  async _onCandidate(msg) {
    const candidate = new RTCIceCandidate(msg.data.candidate);
    if (this.pc && this.pc.remoteDescription) await this.pc.addIceCandidate(candidate).catch(() => {});
    else this.candidateQueue.push(candidate);
  }

  _onRemoteHangup(msg) {
    if (msg.from !== this.peerId) return;
    this.dispatchEvent(new CustomEvent('remoteHangup', { detail: msg.data?.reason }));
    this._cleanup();
  }

  hangup() {
    if (this.peerId) this.sig.sendTo('hangup', this.peerId, { reason: 'colgado' });
    this._cleanup();
  }

  // ───────────── RTCPeerConnection ─────────────
  _createPeerConnection() {
    this.pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    this.pc.onicecandidate = e => { if (e.candidate) this.sig.sendTo('candidate', this.peerId, { candidate: e.candidate }); };
    this.pc.ontrack = e => this.dispatchEvent(new CustomEvent('remoteStream', { detail: e.streams[0] }));
    this.pc.ondatachannel = e => { this.dataChannel = e.channel; this._wireDataChannel(); };
    this.pc.onconnectionstatechange = () => {
      const s = this.pc.connectionState; // connecting | connected | disconnected | failed | closed
      if (s === 'connected') this._setState('connected');
      else if (s === 'disconnected') this._setState('disconnected');
      else if (s === 'failed') { this._error('La conexión falló: no se encontró una ruta entre los dos extremos.'); this._cleanup(); }
    };
  }

  _wireDataChannel() {
    this.dataChannel.onopen = () => this.dispatchEvent(new CustomEvent('dataChannelOpen', { detail: this.dataChannel }));
    this.dataChannel.onclose = () => this.dispatchEvent(new CustomEvent('dataChannelClose'));
  }

  toggleMic() {
    if (!this.localStream) return null;
    const t = this.localStream.getAudioTracks()[0];
    if (t) t.enabled = !t.enabled;
    return t?.enabled;
  }

  toggleCam() {
    if (!this.localStream) return null;
    const t = this.localStream.getVideoTracks()[0];
    if (t) t.enabled = !t.enabled;
    return t?.enabled;
  }

  _cleanup() {
    this.localStream?.getTracks().forEach(t => t.stop());
    this.pc?.close();
    this.pc = null;
    this.localStream = null;
    this.dataChannel = null;
    this.peerId = null;
    this.pendingOffer = null;
    this.candidateQueue = [];
    this._setState('idle');
  }

  _mediaErrorMessage(err) {
    if (err.name === 'NotAllowedError') return 'Permiso de cámara o micrófono denegado. Autorízalo en el navegador e inténtalo de nuevo.';
    if (err.name === 'NotFoundError') return 'No se encontró cámara o micrófono en este equipo.';
    if (err.name === 'NotReadableError') return 'La cámara o el micrófono están siendo usados por otra aplicación.';
    return `No se pudo acceder a los medios: ${err.message}`;
  }
}
