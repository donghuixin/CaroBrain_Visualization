# CaroBrain · V2

[独立脑区](https://brain.jingqilin.site/) · [完整头颈](https://brain.jingqilin.site/#head) · [颈动脉分叉](https://brain.jingqilin.site/#neck) · [管壁近景](https://brain.jingqilin.site/#pulse) · [局部 CFD](https://brain.jingqilin.site/#cfd)

The repository is private. The public site is hosted separately on Sites. The default view opens the IXI165 brain. Serve the repository root over HTTP to run the viewer locally.

## Source data and modifications

- [IXI Dataset](https://brain-development.org/ixi-dataset/), IXI165-HH-1589, [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). The T1 and TOF reconstructions include smoothed contours and display-only vessel repairs. IXI-derived meshes retain CC BY-SA 3.0.
- [Z-Anatomy](https://github.com/Z-Anatomy/Models-of-human-anatomy), CC BY-SA 4.0, and BodyParts3D, DBCLS, CC BY-SA 2.1 Japan. See the [full credits](atlas-license.txt). The atlas includes retouched arteries, simplified meshes and mirrored deep neck muscles. Atlas derivatives retain CC BY-SA 4.0.
- [Eulzer, Richter, Probst, Hundertmark and Lawonn](https://zenodo.org/records/23593571), CC BY 4.0. K012 left carotid simulation data are processed for transient pathline display.
- [Alastruey et al.](https://doi.org/10.1016/j.jbiomech.2006.07.008) and the [openBF](licenses/openBF.txt) example network supply parameters for a linear 1D solution. The cycle view is a model-driven two-field reconstruction. It is for research visualization only. The atlas, IXI and K012 describe separate anatomy.
- [Three.js](licenses/three.txt) and OrbitControls use the MIT license.

## Recovery

The prior production state is preserved by the Git tag `production-v1-20261212` at `a0595ae4514224f886ede8ecfcd98091778a41a0` and the separate Sites saved version 1. Only the current runtime is included in the Sites package. Legacy assets and configuration remain in the private repository. Public rollback is done by redeploying the prior saved Sites version, independently of GitHub.

- [摄像头脉搏演示](rppg/README.md)：纯前端 rPPG 心率估计，位于 `rppg/`，尚未并入公开站点。
