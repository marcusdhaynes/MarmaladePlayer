// Test-only clock encoded into pixels. Never consult the room's clocks.
export const CLOCK_FILTER = (() => {
  // 12 bits cover 1,024 seconds at quarter-second precision. White/black
  // guards at each end reject letterboxing and non-fixture footage.
  const cell = 'floor(X/32)';
  const tick = 'floor(N/6)'; // 24fps synthetic input
  const data = 'mod(floor('+tick+'/pow(2,max(0,'+cell+'-2))),2)';
  const white = 'if(lt('+cell+',2),eq('+cell+',0),if(gte('+cell+',14),eq('+cell+',15),'+data+'))';
  return "[1:v]geq=lum='if("+white+",235,16)':cb=128:cr=128[clock];[0:v][clock]overlay=32:32";
})();

export function readPictureClockCells(values) {
  if (values.length !== 16) return null;
  const bit = value => value >= 185 ? 1 : value <= 70 ? 0 : null;
  const bits = Array.from(values, bit);
  if (bits.includes(null) || bits[0] !== 1 || bits[1] !== 0 ||
      bits[14] !== 0 || bits[15] !== 1) return null;
  return bits.slice(2, 14).reduce((tick, b, i) => tick + b * (2 ** i), 0) / 4;
}

export function installPictureClock(readCellsSource) {
  const readCells = (0, eval)('(' + readCellsSource + ')');
  const cv = document.createElement('canvas');
  cv.width = 16; cv.height = 1;
  const ctx = cv.getContext('2d', {willReadFrequently:true});
  ctx.imageSmoothingEnabled = false;
  window.readMarmaladeTestPictureClock = video => {
    if (!video?.videoWidth || !video.videoHeight || video.readyState < 2) return null;
    const sx = video.videoWidth / 1920, sy = video.videoHeight / 1080;
    ctx.drawImage(video, 32*sx, 47*sy, 512*sx, 2*sy, 0, 0, 16, 1);
    const rgba = ctx.getImageData(0, 0, 16, 1).data;
    return readCells(Array.from({length:16}, (_, i) => rgba[i*4]));
  };
}

export function pictureProgress(previous, next, target, elapsedSeconds, minHeight) {
  if (!next || next.time == null || next.height < minHeight ||
      next.time < target - 1 || next.time > target + elapsedSeconds + 1) return false;
  return previous?.time != null && previous.time >= target - 1 &&
    previous.path === next.path && previous.height === next.height &&
    next.time > previous.time && next.time - previous.time <= 1.5;
}
