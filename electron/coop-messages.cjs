'use strict';
// Explicit allowlist. Host alone publishes the world seed; each peer owns its pose.
function validMessage(value, fromHost) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (value.kind === 'world') return fromHost && Number.isInteger(value.seed) && value.seed >= 0 && value.seed <= 0x7fffffff && Object.keys(value).length === 2;
  const vector = v => Array.isArray(v)&&v.length===3&&v.every(n=>Number.isFinite(n)&&Math.abs(n)<1e6);
  if(value.kind==='impact') return fromHost && Object.keys(value).length===6&&typeof value.returning==='boolean'&&['x','y','z','speed'].every(k=>Number.isFinite(value[k])&&Math.abs(value[k])<1e6)&&value.speed>=0&&value.speed<1000;
  if(value.kind==='disturbance') return fromHost && Object.keys(value).length===6 && typeof value.paper==='boolean' && ['x','y','z','yaw'].every(k=>Number.isFinite(value[k])&&Math.abs(value[k])<1e6);
  if(value.kind==='loose') return fromHost && Object.keys(value).length===5
    && Array.isArray(value.disturbances)&&value.disturbances.length<=8&&value.disturbances.every(v=>Array.isArray(v)&&v.length===6&&v.every(n=>Number.isFinite(n)&&Math.abs(n)<1e6))
    && Array.isArray(value.mutables)&&value.mutables.length<=256&&value.mutables.every(vector)
    && Array.isArray(value.books)&&value.books.length<=24&&value.books.every(v=>Array.isArray(v)&&v.length===6&&v.every(n=>Number.isFinite(n)&&Math.abs(n)<1e6))
    && Array.isArray(value.ledges)&&value.ledges.length<=256&&value.ledges.every(vector);
  if(value.kind==='throw') return !fromHost && Object.keys(value).length===3&&vector(value.origin)&&vector(value.direction);
  if(value.kind==='ledge') return !fromHost && Object.keys(value).length===2&&vector(value.position);
  if(value.kind === 'recover') return fromHost && Object.keys(value).length===5 && (value.player===0||value.player===1) && ['x','y','z'].every(k=>Number.isFinite(value[k])&&Math.abs(value[k])<1e6);
  const allowed=['kind','x','y','z','yaw','pitch','flashlight','crouched','alive','motion','focus','realm'];
  if(value.kind!=='pose'||!Object.keys(value).every(k=>allowed.includes(k)))return false;
  if(value.realm!==undefined&&!['library','wax'].includes(value.realm))return false;
  if(value.motion!==undefined&&!['idle','walk','jump','slide','wallrun','mantle'].includes(value.motion))return false;
  if(value.focus!==undefined&&(!Number.isFinite(value.focus)||value.focus<0||value.focus>1))return false;
  return ['x','y','z'].every(key => Number.isFinite(value[key]) && Math.abs(value[key]) < 1000000)
    && Number.isFinite(value.yaw) && Math.abs(value.yaw) < 1000000
    && Number.isFinite(value.pitch) && Math.abs(value.pitch) <= 1.6
    && typeof value.flashlight === 'boolean' && typeof value.crouched === 'boolean'
    && typeof value.alive === 'boolean';
}
module.exports = {validMessage};
