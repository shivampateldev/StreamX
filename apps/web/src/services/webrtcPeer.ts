/**
 * Browser-native P2P WebRTC helper.
 * Uses zero external STUN/TURN servers (free-first AWS-only architecture).
 * Note: Viewers behind strict symmetric NATs or corporate firewalls may fail to connect without TURN.
 */
export function createPeerConnection(
  onIceCandidate: (candidate: RTCIceCandidate) => void,
  onTrack?: (stream: MediaStream) => void
): RTCPeerConnection {
  const pc = new RTCPeerConnection({ iceServers: [] });
  pc.onicecandidate = (event) => {
    if (event.candidate) {
      onIceCandidate(event.candidate);
    }
  };
  if (onTrack) {
    pc.ontrack = (event) => {
      if (event.streams[0]) {
        onTrack(event.streams[0]);
      }
    };
  }
  return pc;
}
