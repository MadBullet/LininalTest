import * as THREE from 'three';
export type CoopRole = 'host' | 'guest' | null;
export type Pose = {kind:'pose'; x:number; y:number; z:number; yaw:number; pitch:number; flashlight:boolean; crouched:boolean; alive:boolean;motion?:string;focus?:number;realm?:'library'|'wax'};
export class CoopSession {
  public role: CoopRole = null;
  private remote = new THREE.Group();
  private target = new THREE.Vector3();
  private lastSeen = -Infinity;
  private nextSend = 0;
  private nextState = 0;
  public impact:((value:{x:number;y:number;z:number;speed:number;returning:boolean})=>void)|null=null;
  public sharedEvent:((value:{paper:boolean;x:number;y:number;z:number;yaw:number})=>void)|null=null;
  public captureState:(()=>{books:number[][];ledges:number[][];mutables:number[][];disturbances:number[][]})|null=null;
  public receiveState:((state:{books:number[][];ledges:number[][];mutables:number[][];disturbances:number[][]})=>void)|null=null;
  public action:((value:Record<string,unknown>,peer:THREE.Vector3)=>void)|null=null;
  private peerAlive = true;
  public peerBusy=false;
  public localRealm:'library'|'wax'='library';
  private peerRealm:'library'|'wax'='library';
  private peerConnected = false;
  private deadSince = 0;
  private peerPosition = new THREE.Vector3();
  public recovery: ((near:THREE.Vector3)=>THREE.Vector3|null) | null = null;
  public revive: ((pos:THREE.Vector3)=>void) | null = null;
  private pendingSeed: number | null = null;
  private targetYaw = 0;
  private targetHeight = 1;
  private cloth=new THREE.MeshStandardMaterial({color:0x5a6259,roughness:1});
  private legs: THREE.Mesh[] = [];
  private arms:THREE.Mesh[]=[];
  public footstep:((pos:THREE.Vector3)=>void)|null=null;
  private lastFootstep=0;
  private motion='idle';
  private pitch=0;
  private remoteLight=new THREE.SpotLight(0xffead2,46.5,41,Math.PI/5,.65,1.8);
  private lamp = new THREE.Mesh(new THREE.CylinderGeometry(.035,.035,.15,6), new THREE.MeshStandardMaterial({color:0x242424}));
  constructor(private scene:THREE.Scene, private seed:()=>number, private applySeed:(seed:number)=>void, private disconnected:()=>void) {
    const cloth = this.cloth;
    const trousers = new THREE.MeshStandardMaterial({color:0x383a39, roughness:1});
    const skin = new THREE.MeshStandardMaterial({color:0x8b7968, roughness:1});
    const box = (w:number,h:number,d:number,x:number,y:number,z:number,mat:THREE.Material) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat); mesh.position.set(x,y,z); this.remote.add(mesh); return mesh;
    };
    box(.43,.57,.25,0,1.12,0,cloth);
    const head = new THREE.Mesh(new THREE.SphereGeometry(.14,10,8),skin); head.position.y=1.58; this.remote.add(head);
    box(.3,.4,.15,0,1.15,.18,trousers); // small backpack
    for(const side of [-1,1]) {
      this.legs.push(box(.15,.72,.18,side*.12,.45,0,trousers));
      this.arms.push(box(.12,.52,.14,side*.3,1.08,0,cloth));
      box(.17,.12,.29,side*.12,.08,-.04,trousers);
    }
    this.remoteLight.position.set(.3,1.1,-.2);this.remoteLight.target.position.set(.3,1.1,-12);
    this.remote.add(this.remoteLight,this.remoteLight.target);
    this.lamp.position.set(.3,.83,-.1); this.remote.add(this.lamp);
    this.remote.visible=false; scene.add(this.remote);
    window.coop?.onEvent(event => {
      if(event.type==='closed') { this.setRole(null); this.disconnected(); }
      if(event.type==='guest') {
        this.peerConnected=Boolean(event.connected); this.peerAlive=true;
        if(event.connected && this.role==='host') this.publishWorld();
        if(!event.connected) {this.remote.visible=false;this.lastSeen=-Infinity;}
      }
      if(event.type==='message') {
        const value=event.payload as Pose | {kind:'world';seed:number} | {kind:'recover';player:number;x:number;y:number;z:number} | {kind:'loose';books:number[][];ledges:number[][];mutables:number[][];disturbances:number[][]} | {kind:'throw';origin:number[];direction:number[]} | {kind:'ledge';position:number[]} | {kind:'disturbance';paper:boolean;x:number;y:number;z:number;yaw:number} | {kind:'impact';x:number;y:number;z:number;speed:number;returning:boolean};
        if(value?.kind==='impact' && this.role==='guest')this.impact?.(value);
        if(value?.kind==='disturbance' && this.role==='guest') this.sharedEvent?.(value);
        if(value?.kind==='loose' && this.role==='guest') this.receiveState?.(value);
        if((value?.kind==='throw'||value?.kind==='ledge') && this.role==='host') this.action?.(value,this.peerPosition);
        if(value?.kind==='world') {
          if(this.role==='guest') this.applySeed(value.seed); else if(!this.role) this.pendingSeed=value.seed;
        }
        if(value?.kind==='recover' && this.role==='guest' && value.player===1) {
          this.revive?.(new THREE.Vector3(value.x,value.y,value.z));
        }
        if(value?.kind==='pose' && this.role) {
          this.peerRealm=value.realm??'library';
          this.peerConnected=true; this.peerAlive=value.alive;this.peerBusy=['wallrun','mantle','slide','jump'].includes(value.motion??'idle');
          if(value.alive) this.peerPosition.set(value.x,value.y,value.z);
          const now=performance.now();
          if(this.peerRealm===this.localRealm&&this.localRealm==='library'&&(value.motion==='walk'||value.motion==='wallrun')&&now-this.lastFootstep>420&&this.target.distanceToSquared(new THREE.Vector3(value.x,value.y,value.z))>.02) {
            this.footstep?.(new THREE.Vector3(value.x,value.y+.12,value.z));this.lastFootstep=now;
          }
          this.target.set(value.x,value.y,value.z); this.targetYaw=value.yaw;
          this.targetHeight=value.motion==='slide'?.48:value.crouched ? .68 : 1;this.motion=value.motion??'idle';this.pitch=value.pitch;
          this.remoteLight.visible=value.flashlight;
          const focus=value.focus??0;this.remoteLight.intensity=46.5+(90-46.5)*focus;this.remoteLight.distance=48+57*focus;this.remoteLight.angle=.56+(.13-.56)*focus;
          if(!this.remote.visible) this.remote.position.copy(this.target);
          this.remote.visible=value.alive&&this.peerRealm==='library'&&this.localRealm==='library';
          this.lastSeen=performance.now();
        }
      }
    });
  }
  setRole(role:CoopRole):void {
    this.peerBusy=false;this.peerRealm='library';
    this.role=role;this.cloth.color.setHex(role==='host'?0x67615a:0x5a6259); this.peerConnected=false; this.peerAlive=true; this.deadSince=0; this.remote.visible=false; this.lastSeen=-Infinity;
    if(role==='guest' && this.pendingSeed!==null) this.applySeed(this.pendingSeed);
    this.pendingSeed=null;
  }
  peer():THREE.Vector3|null{return this.peerConnected&&this.peerRealm==='library'&&this.localRealm==='library'?this.peerPosition:null;}
  publishWorld():void { if(this.role==='host') window.coop?.send({kind:'world',seed:this.seed()}); }
  update(dt:number,pose:Pose):void {
    if(!this.role) return;
    const now=performance.now();
    if(this.localRealm==='wax'||this.peerRealm==='wax')this.remote.visible=false;
    if(this.role==='host' && this.peerConnected&&this.peerRealm==='library'&&this.localRealm==='library') {
      if(!pose.alive || !this.peerAlive) {
        if(!this.deadSince) this.deadSince=now;
        if(now-this.deadSince>1500) {
          if(!pose.alive && !this.peerAlive) {
            this.applySeed(this.seed()); this.peerAlive=true; this.deadSince=0;
          } else {
            const near=pose.alive?new THREE.Vector3(pose.x,pose.y,pose.z):this.peerPosition;
            const target=this.recovery?.(near);
            if(target) {
              if(!pose.alive) this.revive?.(target);
              else {window.coop?.send({kind:'recover',player:1,x:target.x,y:target.y,z:target.z});this.peerAlive=true;}
              this.deadSince=0;
            }
          }
        }
      } else this.deadSince=0;
    }
    if(this.role==='host' && now>=this.nextState) {
      if(this.captureState) window.coop?.send({kind:'loose',...this.captureState()});
      this.nextState=now+100;
    }
    if(now>=this.nextSend) { window.coop?.send(pose); this.nextSend=now+50; }
    if(now-this.lastSeen>3000) this.remote.visible=false;
    if(this.remote.visible) {
      const distance=this.remote.position.distanceTo(this.target);
      if(distance>15) this.remote.position.copy(this.target);
      else this.remote.position.lerp(this.target,1-Math.exp(-dt*14));
      const delta=Math.atan2(Math.sin(this.targetYaw-this.remote.rotation.y),Math.cos(this.targetYaw-this.remote.rotation.y));
      this.remote.rotation.y+=delta*(1-Math.exp(-dt*14));
      this.remote.scale.y=THREE.MathUtils.lerp(this.remote.scale.y,this.targetHeight,1-Math.exp(-dt*14));
      this.remoteLight.target.position.y=1.1-Math.sin(this.pitch)*12;
      this.remoteLight.target.position.z=-Math.cos(this.pitch)*12;
      this.legs.forEach((leg,i)=>leg.rotation.x=this.motion==='jump'?.45:distance>.06?Math.sin(now*.009+i*Math.PI)*.35:0);
      this.arms.forEach((arm,i)=>arm.rotation.x=this.motion==='mantle'?-2.5:this.motion==='wallrun'?-1.5:this.motion==='jump'?-.7:distance>.06?-Math.sin(now*.009+i*Math.PI)*.2:0);
    }
  }
}
