import type { ZoneId } from './ZoneSystem';
import { hash2i } from '../math/SeededRandom';
export const SPACE_SIZE=112;
export const SPACE_ZONES:ZoneId[]=['enclosed_portals','lattice_canopy','vertigo_canyon','fluorescent_void','pale_birch_vault','cathedral_atrium','tilted_subsidence','catalog_well','monolith_collapse','paper_bindery','reading_amphitheater'];
export function spaceCoordinates(x:number,z:number):[number,number]{return [Math.floor((x+SPACE_SIZE/2)/SPACE_SIZE),Math.floor((z+SPACE_SIZE/2)/SPACE_SIZE)];}
export function spaceTheme(x:number,z:number,seed:number):ZoneId {
  if(x===0&&z===0)return 'entrance_amber';
  // Adjacent compositions cannot repeat a theme. A seed changes the permutation, not connectivity.
  const offset=Math.floor(hash2i(0,0,seed+37001)*11);
  return SPACE_ZONES[((x*5+z*7+offset)%11+11)%11];
}
