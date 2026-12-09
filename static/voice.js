const codecs = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];

export function canRecordVoice() {
  return Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
}

export async function recordVoice(signal, onAudio, onError) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const release = () => stream.getTracks().forEach((track) => track.stop());
  if (signal.aborted) {
    release();
    return null;
  }
  const mimeType = codecs.find((codec) => MediaRecorder.isTypeSupported(codec));
  try {
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : {});
    const parts = [];
    let timer;
    function stop() {
      clearTimeout(timer);
      if (recorder.state === "recording") recorder.stop();
    }
    function cancel() {
      stop();
      release();
    }
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      release();
    }
    signal.addEventListener("abort", cancel, { once: true });
    recorder.addEventListener("dataavailable", (event) => {
      if (event.data.size) parts.push(event.data);
    });
    recorder.addEventListener("error", () => {
      finish();
      if (!signal.aborted) onError();
    });
    recorder.addEventListener("stop", () => {
      finish();
      if (signal.aborted) return;
      const audio = new Blob(parts, { type: recorder.mimeType || parts[0]?.type });
      if (audio.size && audio.size <= 2 * 1024 * 1024) onAudio(audio);
      else onError();
    });
    recorder.start();
    timer = setTimeout(stop, 45000);
    return stop;
  } catch (error) {
    release();
    throw error;
  }
}
