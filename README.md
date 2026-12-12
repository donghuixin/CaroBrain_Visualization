# Blood Atlas · 头颈血管观测

Interactive head and neck anatomy, cervical wall motion, measurement rings,
phase-linked diameter/flow/pressure charts and tissue visibility controls.

Intended public URL: https://brain.jingqilin.site/

## Sources and interpretation

Anatomical assets derive from [Z-Anatomy](https://github.com/Z-Anatomy/Models-of-human-anatomy)
(CC BY-SA 4.0) and BodyParts3D / DBCLS (CC BY-SA 2.1 Japan).
Full upstream attribution and third-party notices: [licenses/Z-Anatomy.txt](licenses/Z-Anatomy.txt).
Derived anatomical assets retain the applicable attribution and share-alike license.

This is an illustrative visualization, not a patient-specific reconstruction.
The dynamic carotid lumen and wall were rebuilt from atlas paths with explicit
diameter, wall-thickness and branch-position assumptions. Muscle appearance
includes an AI-generated texture. Neck wall motion is prescribed separately
from the illustrative Windkessel pressure calculation; no CFD or FSI is solved.
The interface identifies the curves as example model outputs, not measurements.

## Hosting

This GitHub repository is private. The current account does not support GitHub
Pages for private repositories. Website hosting is prepared separately through
Sites, with the intended custom domain `brain.jingqilin.site`.

The hosting package uses standard glTF buffers smaller than 25 MiB, with all
405 original buffer views verified byte-identical. No geometry, materials or
morph targets are changed. The original GLB remains in this private repository.
DNS must use the target returned by the hosting provider, not the GitHub Pages
target used by the owner's personal homepage.

Published: **https://brain.jingqilin.site/** — public access with active HTTPS.
GitHub remains private. The website is hosted by Sites / Cloudflare, separately
from GitHub Pages. Pushing this repository alone does not redeploy the Site.
