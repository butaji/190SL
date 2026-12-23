export const tiers = ['Low','Medium','High','Ultra'];

// Use hardware hints for startup only. Then let the actual renderer decide.
export function initialTier(cores, memory, mobile, pixels) {
  if (cores <= 4 || memory <= 3) return 0;
  return mobile || pixels > 5000000 || cores < 8 ? 1 : 2;
}

export class PerformanceMeter {
  constructor(level) {
    this.level = level;
    this.scale = 1;
    // Highest setting still worth trying. A step up that proved too heavy is
    // not tried again: going back and forth redraws shadows and scenery.
    this.ceiling = 3;
    this.sharpest = 1;
    this.climbed = false;
    this.seconds = this.frames = this.good = this.bad = 0;
    this.cooldown = 2;
  }
  sample(dt, hidden) {
    if (hidden || dt > 1 || dt <= 0) {
      this.frames = this.seconds = this.good = this.bad = 0;
      return false;
    }
    if (this.cooldown > 0) { this.cooldown -= dt; return false; }
    this.frames++;
    this.seconds += dt;
    if (this.seconds < 2) return false;
    const fps = this.frames/this.seconds;
    this.seconds = this.frames = 0;
    this.good = fps > 56 ? this.good+1 : 0;
    this.bad = fps < (this.level ? 54 : 28) ? this.bad+1 : 0;
    if (this.bad >= 2 || fps < 23) {
      // Give up effects before sharpness: a soft image on a retina screen
      // looks worse than a simpler scene at native detail.
      if (this.level > 0) {
        this.level--;
        if (this.climbed) this.ceiling = this.level;
      }
      else if (this.scale > 0.86) {
        this.scale = Math.max(0.85,this.scale-0.15);
        if (this.climbed) this.sharpest = this.scale;
      }
      else return false;
      this.climbed = false;
      this.cooldown = 2;
    } else if (this.good >= 5) {
      if (this.scale < this.sharpest) this.scale = Math.min(1,this.scale+0.15);
      else if (this.scale === 1 && this.level < this.ceiling) this.level++;
      else return false;
      this.climbed = true;
      this.cooldown = 4;
    } else return false;
    this.bad = this.good = 0;
    return true;
  }
}
