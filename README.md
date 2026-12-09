# Golden Hour Grassland

An atmospheric, browser-based 3D open-world exploration and mystery game built with **Three.js** and vanilla JavaScript. Wander across endless sunlit meadows, uncover a multi-stage treasure hunt, cross dark waters to a shadowed forest island, and survive the night.

## Features

- **Infinite Procedural World:** Player-centered chunk streaming (`InstancedMesh`) featuring rolling golden-hour hills, dense swaying grass, variable ponds and lakes with size-based discovery captions, and towering hilltop **Old Oaks** with visit tracking.
- **Shadowed Forest Island:** Rare water-surrounded forest islands reachable via a walkable bridge, packed with dense overlapping canopies, blocked sunlight, and deep shadowy mist.
- **Mysterious Journal Treasure Hunt (`[M]`):** Find the Traveler's Journal near spawn and follow a progressive 3-stage clue chain to uncover a hidden Relic Chest packed with creator Easter eggs.
- **Unlockable Night Mode:** Claiming the treasure unlocks a starry moonlit **Night Mode** where procedural Shadow Stalkers emerge from the dark—survive as long as you can and defend yourself by throwing stones.
- **Tactile HUD & Navigation:** Minimalist indie title screen, compact glassmorphic controls (`Walk`, `Brisk`, `Sprint`, `Sound`, `Wind`), and a rotating top-right radar minimap with elevation contour shading.

## Controls

| Key / Action | Effect |
| :--- | :--- |
| **`W` `A` `S` `D`** / **Arrow Keys** | Move across the terrain |
| **`Shift`** (or HUD toggle) | Switch between `Walk`, `Brisk`, and `Sprint` |
| **Mouse Move** (Click to Lock) | Look around |
| **`M`** | Open / Close the Treasure Journal |
| **Left Click** *(Night Mode)* | Throw a stone at approaching Shadow Stalkers |

## Tech Stack

- **Rendering:** Three.js (`InstancedMesh`, custom sky & terrain shading)
- **Language:** Modular Vanilla JavaScript (ES Modules), HTML5, CSS3
- **Performance:** Zero-allocation frame loops, deterministic terrain height sampling (`getHeight(x, z)`), and capped pixel ratio (`<= 1.5`) for steady 60 FPS on everyday laptops.


## Licence

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the “Software”), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

For permissions, licensing inquiries, or other authorized uses, please contact the copyright holder.

## Author

Created by **Mohamin Mir**
