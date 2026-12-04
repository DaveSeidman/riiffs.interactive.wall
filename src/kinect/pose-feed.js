import { MAX_TRACKED_PEOPLE } from "../experience/body.js";

export function kinectPoseFrame(data) {
  if (!Array.isArray(data?.people) || !Array.isArray(data.cams) || !Number.isFinite(data.t))
    return null;
  const people = [];
  for (const person of data.people) {
    if (!Number.isSafeInteger(person?.id) || !Array.isArray(person.joints) || person.joints.length !== 33)
      continue;
    const joints = person.joints.map(joint => {
      if (!Array.isArray(joint) || joint.length !== 4 || !joint.every(Number.isFinite))
        return { p3: null, vis: 0 };
      const [x, y, z, vis] = joint;
      return { p3: { x, y, z }, vis };
    });
    people.push({ id: person.id, joints, cams: person.cams });
    if (people.length === MAX_TRACKED_PEOPLE) break;
  }
  return { version: 1, type: "frame", source: "kinect", cameraCount: data.cams.length, time: data.t, people };
}

export function connectKinectPoseFeed(port, onFrame, onSettings) {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const url = `${protocol}//${location.hostname}:${port}`;
  let socket, retry, closed = false;
  const connect = () => {
    socket = new WebSocket(url);
    socket.onmessage = ({ data }) => {
      if (typeof data !== "string") return;
      let message;
      try { message = JSON.parse(data); } catch { return; }
      if (message?.type === "output-settings") {
        onSettings?.(message);
        return;
      }
      if (message?.type !== "poses" || Math.abs(Date.now() - message.t) > 1000) return;
      const frame = kinectPoseFrame(message);
      if (frame) onFrame(frame);
    };
    socket.onclose = () => {
      if (!closed) retry = setTimeout(connect, 1000);
    };
  };
  connect();
  return () => {
    closed = true;
    clearTimeout(retry);
    socket?.close();
  };
}
