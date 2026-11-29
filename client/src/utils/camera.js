// Camera switching that actually works on phones.
//
// What went wrong before: switchCamera() asked for a SECOND camera stream
// while the first was still open. Most Android phones can only open one
// camera at a time, so the request failed (NotReadableError); it also used
// `facingMode: { exact }`, which throws on devices/browsers that don't report
// facingMode, and it bailed out silently before the peer connection existed
// (i.e. while "Calling…"). This helper does it in the order mobile hardware
// needs, with fallbacks:
//
//   1. release the current camera track
//   2. try the opposite facingMode (exact, then ideal)
//   3. fall back to the next physical camera by deviceId
//   4. if everything fails, bring the original camera back so the call is
//      never left without video

const videoConstraints = (extra, quality) => ({
  width: { ideal: quality.width },
  height: { ideal: quality.height },
  ...(quality.frameRate ? { frameRate: { ideal: quality.frameRate } } : {}),
  ...extra,
});

const gum = async (extra, quality) => {
  const stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints(extra, quality), audio: false });
  return stream.getVideoTracks()[0];
};

const facingOf = (track, fallback) => {
  const f = track?.getSettings?.().facingMode;
  if (f === "user" || f === "environment") return f;
  return fallback;
};

export const listCameras = async () => {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((d) => d.kind === "videoinput");
  } catch {
    return [];
  }
};

// Should the flip button be offered at all?
export const canFlipCamera = async () => {
  if (!navigator.mediaDevices?.getUserMedia) return false;
  const cams = await listCameras();
  if (cams.length > 1) return true;
  // Some mobile browsers list a single device until a camera has been used;
  // on touch devices that support facingMode, still offer it and let the
  // attempt report "only one camera" if that turns out to be true.
  const touch = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  return !!(touch && navigator.mediaDevices.getSupportedConstraints?.().facingMode);
};

/**
 * Switch to the other camera.
 * @param {MediaStreamTrack|null} current   the live camera track (stopped here)
 * @param {"user"|"environment"} facing     the facing mode currently in use
 * @param {{width:number,height:number,frameRate?:number}} quality
 * @returns {Promise<{ track: MediaStreamTrack, facing: "user"|"environment" }>}
 * @throws Error with .code = "single-camera" | "failed"
 */
export const switchCameraTrack = async (current, facing, quality = { width: 1280, height: 720, frameRate: 30 }) => {
  const wanted = facing === "user" ? "environment" : "user";
  const currentDeviceId = current?.getSettings?.().deviceId;
  const wasEnabled = current ? current.enabled : true;

  // 1) Free the camera before opening another (required on most Android phones).
  current?.stop();

  const attempts = [
    () => gum({ facingMode: { exact: wanted } }, quality),
    () => gum({ facingMode: { ideal: wanted } }, quality),
  ];

  let track = null;
  for (const attempt of attempts) {
    try {
      const t = await attempt();
      // `ideal` can quietly hand back the SAME camera; only accept a real change.
      if (currentDeviceId && t.getSettings?.().deviceId === currentDeviceId && facingOf(t, null) !== wanted) {
        t.stop();
        continue;
      }
      track = t;
      break;
    } catch {
      /* try the next strategy */
    }
  }

  // 3) Cycle by deviceId (laptops, tablets, phones whose cameras don't report facingMode).
  if (!track) {
    const cams = await listCameras();
    const others = cams.filter((c) => c.deviceId && c.deviceId !== currentDeviceId);
    for (const cam of others) {
      try {
        track = await gum({ deviceId: { exact: cam.deviceId } }, quality);
        break;
      } catch {
        /* next camera */
      }
    }
  }

  if (!track) {
    // 4) Nothing else worked - restore the original camera.
    let restored = null;
    try {
      restored = await gum(currentDeviceId ? { deviceId: { exact: currentDeviceId } } : { facingMode: { ideal: facing } }, quality);
      restored.enabled = wasEnabled;
    } catch {
      /* the caller reports the failure */
    }
    const single = (await listCameras()).length <= 1;
    const err = new Error(single ? "This device only has one camera." : "Couldn't switch cameras.");
    err.code = single ? "single-camera" : "failed";
    err.restoredTrack = restored;
    throw err;
  }

  track.enabled = wasEnabled;
  return { track, facing: facingOf(track, wanted) };
};
