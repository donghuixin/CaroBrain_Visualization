# CaroBrain · 多尺度头颈血流动力学仿真与交互可视化

本分支 `research/multiscale-hemodynamics` 从 [V2 网站快照 b427302](https://github.com/ljqljqljq8/CaroBrain_Visualization/commit/b427302c0cef7b97bc99dbe5db55398ba1be93ae) 建立，用于研究、复核与后续接入。根目录保留 V2 运行文件和 [原版说明与来源](docs/production-v2.md)。部署仍由独立站点管理。本分支含研究数据，请勿将整个仓库作为静态站点发布。

| 工作内容 | 入口 |
|---|---|
| 复算结论与工况说明 | [IXI165 复现记录](versions/ixi165_repro_v1/README.md) · [方法与边界](versions/ixi165_repro_v1/docs/methods.md) |
| 交互对照 | [本地 HTML](versions/ixi165_repro_v1/reports/verification/index.html) · [32 个工况汇总](versions/ixi165_repro_v1/reports/verification/summary.csv) · [逐段指标](versions/ixi165_repro_v1/reports/verification/by_part.csv) |
| 非线性一维求解 | [C++ 内核](versions/ixi165_repro_v1/src/solver.cpp) · [求解入口](versions/ixi165_repro_v1/src/reproduce.py) · [批量运行](versions/ixi165_repro_v1/src/batch.py) |
| 配置与几何 | [v5](versions/ixi165_repro_v1/inputs/v5) · [v4](versions/ixi165_repro_v1/inputs/v4) · [附加工况](versions/ixi165_repro_v1/inputs/cases) · [历史归档](versions/ixi165_repro_v1/inputs/legacy) |
| 三维数据 | [Willis 环 CFD v2](versions/ixi165_repro_v1/inputs/cfd) · [颈部 K012](assets/source/Eulzer-2.0.1-K012) |
| 交互展示工程 | [V2 说明](docs/neuro/v2.md) · [源码](src/web/neuro/v2) · [资产生成](src/assets/neuro) · [场景配置](config/neuro) |
| 可追溯性 | [校验记录](versions/ixi165_repro_v1/results/run01/audit.json) · [上游 openBF](versions/ixi165_repro_v1/inputs/openBF) · [图谱来源](docs/模型与来源.md) |

## 获取分支

需有该私有仓库的读取权限。四个 CFD 数组由 Git LFS 保存，合计 408,558,400 字节。完整校验前请拉取这些对象。若只读说明、查看汇总或使用离线对照页，可在克隆时设置 GIT_LFS_SKIP_SMUDGE=1。

```powershell
git lfs install
git clone --branch research/multiscale-hemodynamics --single-branch https://github.com/ljqljqljq8/CaroBrain_Visualization.git CaroBrain-Research
Set-Location CaroBrain-Research
git lfs pull
git lfs fsck
```

## 离线核验

用浏览器直接打开 `versions/ixi165_repro_v1/reports/verification/index.html`。如需重新校验，使用 Python 3.11 和[核验依赖](versions/ixi165_repro_v1/requirements.txt)。核验读取保存的 NPZ、原始波形与字节摘要，无需执行 DLL。

```powershell
python -m pip install -r versions/ixi165_repro_v1/requirements.txt
python -B -X utf8 versions/ixi165_repro_v1/src/verify.py verification run01
```

快照含 46 组公开一维资料，32 个带输入的工况完成独立复算，共 5,474,000 个对照值。v4/v5 正式结果取自 `results/run01`，v3 正式结果取自 `results/taper03`。run01 下的 v3 仅供均匀半径敏感性比较。再次求解请按方法文档使用新的批次名，建议用本机编译器重建内核。Windows DLL 用于追踪原始运行版本，快照按 SHA-256 固定，避免直接修改已归档的文件。

## 本地查看头颈场景

从仓库根目录执行以下命令。预览器仅开放视图所需资源。V2 现有页面使用 33 段线性模型，尚未切换至研究目录的 97 条血管网络。根目录和分目录中的相同资产共享 Git 对象，分别用于现有网页和构建脚本。编辑视图优先修改 `src/web/neuro/v2`。

```powershell
npm install --prefix src/web --no-save --no-package-lock three@0.180.0
python -B tools/serve_neuro.py --version v2 --check
python -B tools/serve_neuro.py --version v2 --port 8792
```

访问 http://127.0.0.1:8792/ 。查看已生成的三维模型无需原始扫描。若重建脑组织和 MRA 几何，需从 [IXI Dataset](https://brain-development.org/ixi-dataset/) 获取以下原始文件，放在 `assets/source/IXI165`。原始受试者影像不纳入 Git。

| 文件 | SHA-256 |
|---|---|
| IXI165-HH-1589-MRA.nii.gz | `1f44440c4c221cd918e886f7cd0d5795c8119b625d37a2c168646c2da268d44c` |
| IXI165-HH-1589-T1.nii.gz | `614045f8798ba3a0f5bbf7d2ed96678b795f971fcbb4e60a95d32fc6bba2e18a` |

## 研究边界

- 原工程的分叉损失和闭塞条件根据公开方法独立重建。波形对照用于数值验证，未经过个体临床验证。
- Willis 环 CFD v2 为原方发布的计算场，入口关联 v4 基线。K012 与 IXI165 来自不同个体。尚未重新求解三维 CFD。
- [原始模型与数据许可](versions/ixi165_repro_v1/docs/methods.md)分别适用。仅供私有研究维护，未对第三方资产授予新的再分发许可。
