export type PresenceEvent = 'extra_step' | 'orbit_steps' | 'paper_flutter' | 'book_recede' | 'dust_trace' | 'peripheral';
/** Long quiet exploration, short restrained waves. No timers continue while paused. */
export class PresenceDirector {
  private phase: 'calm' | 'wave' = 'calm';
  private remaining: number;
  private eventDelay = 0;
  private wasMoving = false;
  private extraStepDelay = -1;
  private deck: PresenceEvent[] = [];
  public intensity = 0;
  constructor(private random: () => number = Math.random) { this.remaining = 45 + random()*35; }
  public update(dt: number, moving: boolean): PresenceEvent[] {
    const events: PresenceEvent[] = [];
    this.remaining -= dt;
    if (this.remaining <= 0) {
      if (this.phase === 'calm') { this.phase='wave'; this.remaining=28+this.random()*14; this.eventDelay=2; }
      else { this.phase='calm'; this.remaining=100+this.random()*80; this.extraStepDelay=-1; }
    }
    const target = this.phase==='wave' ? Math.min(1,this.remaining/5) : 0;
    this.intensity += (target-this.intensity)*(1-Math.exp(-dt*.6));
    if (this.phase==='wave') {
      if (this.wasMoving&&!moving&&this.extraStepDelay<0&&this.random()<.45) this.extraStepDelay=.6+this.random()*.5;
      if(this.extraStepDelay>=0) { this.extraStepDelay-=dt; if(this.extraStepDelay<0) events.push('extra_step'); }
      this.eventDelay-=dt;
      if(this.eventDelay<=0) {
        this.eventDelay=8+this.random()*6;
        if(!this.deck.length) {
          this.deck=['orbit_steps','paper_flutter','book_recede','dust_trace','peripheral'];
          for(let i=this.deck.length-1;i>0;i--) { const j=Math.floor(this.random()*(i+1)); [this.deck[i],this.deck[j]]=[this.deck[j],this.deck[i]]; }
        }
        events.push(this.deck.pop()!);
      }
    }
    this.wasMoving=moving;
    return events;
  }
}
