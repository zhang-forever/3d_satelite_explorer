/** Encounter-plane parameters in metres. Angle is measured from the miss vector. */
export type Plane = { miss: number; radius: number; major: number; aspect: number; angle: number };

/** Integrate a Gaussian over the combined hard-body disk. The centre of each
 * ray is the Gaussian mean. The radial integral is analytic, leaving just
 * the angular quadrature. Bounds reflect the interactive parameter domain. */
export function diskProbability({miss, radius, major, aspect, angle}: Plane) {
  if (![miss,radius,major,aspect,angle].every(Number.isFinite) ||
      miss < 0 || radius <= 0 || major <= 0 || aspect < 1 || aspect > 3) {
    throw new RangeError("Invalid encounter plane");
  }
  const inside = miss < radius;
  const cone = inside ? Math.PI : Math.asin(radius / miss);
  const n = 512;
  const rotation = angle * Math.PI / 180;
  let total = 0;
  for (let i=0; i<n; i++) {
    const u = Math.PI * ((i+.5)/n-.5);
    // Cluster samples near tangency to remove the square-root singularity.
    const theta = inside ? 2*u : cone*Math.sin(u);
    const weight = inside ? 2 : cone*Math.cos(u);
    const along = miss*Math.cos(theta);
    const halfChord = Math.sqrt(Math.max(0,radius**2-(miss*Math.sin(theta))**2));
    const near = inside ? 0 : Math.max(0,along-halfChord);
    const far = Math.max(0,along+halfChord);
    const q = 1 + (aspect**2-1)*Math.sin(theta-rotation)**2;
    const k = q / (2*major**2);
    const mass = Math.exp(-k*near**2) * -Math.expm1(-k*(far-near)*(far+near));
    total += weight*aspect*mass/q;
  }
  return Math.min(1,total/(2*n));
}

/** Worst orientation for a circular disk, holding the projected aspect
 * ratio fixed. Search the major-axis standard deviation on a log scale. */
export function peakProbability(input: Plane) {
  const {miss,radius} = input;
  if (miss <= radius) return {pc:miss===radius ? .5 : 1, major:0};
  let lo = Math.log((miss-radius)/8);
  let hi = Math.log(4*miss);
  const evaluate = (x:number) => diskProbability({...input,angle:0,major:Math.exp(x)});
  const ratio = (Math.sqrt(5)-1)/2;
  let a = hi-ratio*(hi-lo), b = lo+ratio*(hi-lo);
  let left = evaluate(a), right = evaluate(b);
  for (let i=0; i<36; i++) {
    if (left < right) {
      lo = a; a = b; left = right;
      b = lo+ratio*(hi-lo); right = evaluate(b);
    } else {
      hi = b; b = a; right = left;
      a = hi-ratio*(hi-lo); left = evaluate(a);
    }
  }
  const best = (lo+hi)/2;
  return {pc:evaluate(best),major:Math.exp(best)};
}
