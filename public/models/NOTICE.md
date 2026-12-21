# Third-party 3D model assets

These GLB files are loaded lazily only when the chase camera locks onto an
object. The procedural models in `src/components/globe/models.ts` remain the
synchronous fallback.

| File | Source | Credit / licence |
|---|---|---|
| `iss.glb` | NASA 3D Resources — *International Space Station (ISS) (A)* (`nasa/NASA-3D-Resources`) | NASA. Not subject to US copyright; credit NASA. NASA insignia and logos are not used, and no NASA endorsement is implied. |
| `payload.glb` | NASA 3D Resources — *Landsat 8* (`nasa/NASA-3D-Resources`) | NASA. Not subject to US copyright; credit NASA. No endorsement implied. |
| `hubble.glb` | NASA 3D Resources — *Hubble Space Telescope (A)* (`nasa/NASA-3D-Resources`) | NASA. Not subject to US copyright; credit NASA. No endorsement implied. |
| `css.glb` | `Flowm/satvis-3d-models` — generated from published dimensions (`generators/tiangong.ts`) | MIT © 2018 Florian Mauracher. Built from published dimensions. |
| `starlink.glb` | `Flowm/satvis-3d-models` — generated (`generators/starlink.ts`) | MIT © 2018 Florian Mauracher. Built from published dimensions. |
| `oneweb.glb` | `Flowm/satvis-3d-models` — generated (`generators/oneweb.ts`) | MIT © 2018 Florian Mauracher. Built from published dimensions. |
| `gps.glb` | `Flowm/satvis-3d-models` — generated (`generators/gnss.ts`) | MIT © 2018 Florian Mauracher. Built from published dimensions. |
| `glonass.glb` | `Flowm/satvis-3d-models` — generated (`generators/gnss.ts`) | MIT © 2018 Florian Mauracher. Built from published dimensions. |
| `galileo.glb` | `Flowm/satvis-3d-models` — generated (`generators/gnss.ts`) | MIT © 2018 Florian Mauracher. Built from published dimensions. |
| `beidou.glb` | `Flowm/satvis-3d-models` — generated (`generators/gnss.ts`) | MIT © 2018 Florian Mauracher. Built from published dimensions. |

The Draco decoder files in `public/draco/` come from `three/examples/jsm/libs/draco/`
(MIT © 2011-2024 three.js authors; Draco © Google LLC, Apache-2.0).

## MIT licence (satvis-3d-models)

Copyright (c) 2018 Florian Mauracher

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
