# 复算方法、来源与检查

## 运行与校验

在 Windows PowerShell 进入本版本根目录 `E:\Projects\Research\Visualization\Blood\versions\ixi165_repro_v1`。已测试 Anaconda Python 3.11.5、NumPy 2.4.4 和 PyYAML 6.0。导入及求解时均可断网运行，不依赖网站。请保留 Python 的断言检查，不加 `-O`。

查看原结果只需在浏览器打开 [index.html](../reports/verification/index.html)。离线核对已有结果可运行以下命令。

```powershell
python -B -X utf8 src/verify.py verification run01
python -B -X utf8 src/compare.py run01
python -B -X utf8 src/audit.py run01
```

使用最终版 C++ 内核，在新的批次目录重算全部 32 例并生成报告。下例批次名称可替换成其他未用名称。只想重算 v5 基线时可单独运行 `python -B -X utf8 src/reproduce.py v5 --batch v5only`。

```powershell
python -B -X utf8 src/batch.py --batch run02 --jobs 5
python -B -X utf8 src/control.py run02
python -B -X utf8 src/compare.py run02 --out check02
python -B -X utf8 src/audit.py run02 --save
python -B -X utf8 src/verify.py check02 run02
```

批处理默认跳过已有文件。验证同一批次可加 `--verify-existing` 重新在内存中计算并做精确比较。原始 run01 的 v3 为敏感性对照，复验正式结果请按以下方式分别运行。

```powershell
python -B -X utf8 src/batch.py --versions v4 v5 --batch run01 --verify-existing
python -B -X utf8 src/batch.py --versions v3 --batch taper03 --verify-existing
```

`tools/bridge_c.dll` 为最终版，按当前机器编译。更换 CPU 时可用 `src/build.ps1` 重建为新文件，批处理加 `--lib bridge_rebuild.dll`，对照程序在批次名后传入 `bridge_rebuild.dll`。默认编译器为 Strawberry Perl 附带的 MinGW g++，可以用 `-Compiler` 指定兼容路径。

```powershell
& .\src\build.ps1 -Name bridge_rebuild.dll
```

保留较早的 bridge_a 和 bridge_b 以追踪已存数组的第三个摘要字段。两套主要基线初算使用 A，B 加入闭塞端面处理，C 加入 v3 的半径处理。用 B 和 C 重跑 v4/v5 基线，在本机的 SI 数组与 A 逐值相等。旧版 B 的 v3 结果可用 `python -B -X utf8 src/compare.py run01 --v3-batch run01` 查看。其他机器或编译器的浮点舍入可能不同。

## 公开数据与许可

- [Neurosimulator 展示页](https://neurosimulator.ai/brain/)和[公开工况索引](https://app.neurosimulator.ai/sims/hemo/index.json)。以具体工况元数据为准，索引子集见 [hemo-index-selection.json](../inputs/hemo-index-selection.json)。
- [v3 基线](https://app.neurosimulator.ai/sims/hemo/ixi165-1d-v3fc1-baseline/header.json)、[v4 基线](https://app.neurosimulator.ai/sims/hemo/ixi165-1d-v4fc1-baseline/header.json)、[v5 基线](https://app.neurosimulator.ai/sims/hemo/ixi165-1d-v5fc1-baseline/header.json) 和 [CFD v2](https://app.neurosimulator.ai/sims/hemo/ixi165-cfd-v2-baseline/header.json)。一维数据采用原方公开的 fc1 空间裁切版本。模型包含上游供血网络及外周床，不能将整张网络视为 IXI165 的个体实测。
- [INSIGNEO/openBF](https://github.com/INSIGNEO/openBF/tree/928c046906687c1347bf5496b47325acd0b2c032) 2.8.0，Copyright 2023 INSIGNEO Institute for in silico Medicine，见[随附说明](../inputs/openBF/LICENSE)及 [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0)。本地 C++ 内核根据上游算法重写，改用内存输出、化简后的节点牛顿求解，并按 Neurosimulator 的元数据重建定制条件。
- [IXI Dataset](https://brain-development.org/ixi-dataset/) 是原方所用解剖影像的来源之一。原方记录了 [Alastruey 等，2007](https://doi.org/10.1016/j.jbiomech.2006.07.008) 的参数及入口来源。原方模拟文件、模型及自有代码与上游开源库分别记录，本地保存不推定第三方资产可以公开再分发。本次未对外发布。

若在新副本中重新获取输入，可使用下列命令。已存在相同文件时复用，不同内容会拒绝覆盖。原站如更新索引，请使用新的独立版本。

```powershell
python -B -X utf8 src/upstream.py
python -B -X utf8 src/acquire.py v4 v5 cases cfd
python -B -X utf8 src/fields.py
python -B -X utf8 src/legacy.py
```

原方公开 1D 数据中的求解器文件和出口记录按提供的 SHA-256 比对，共核验 139 项。裁切后的图、中心线和波形不能沿用裁切前摘要，另做本地 SHA-256、数组长度、偏移和有限值检查。三维源头 header 摘要还与显示版本的索引交叉核对。首次校验记录包括 171 个本地文件摘要。未重复保存预览图、预览脚本或 16 位低精度显示副本，保留其索引和全精度源字段。本目录聚焦一维血流及其关联的三维 CFD，不含其他卒中灌注、神经活动场景或未经公开裁切的面部数据。

## 求解与对齐

1. [reproduce.py](../src/reproduce.py) 读取每个工况的 YAML 和入口 DAT。求解阶段不读取原方的四个结果数组，也没有按参考波形拟合参数。输入文件中有 4 处时间戳局部递减，保留原文件顺序并沿用上游二分选段逻辑，未手工重排。根部入口为给定流量，周期 1 s。基线含 37 个三元 Windkessel 末端。血液密度 1060 kg/m³，动力黏度 0.004 Pa·s。
2. [solver.cpp](../src/solver.cpp) 求解面积 A 和流量 Q 的一维质量守恒与动量方程。弹性管壁压力为 P = β(√(A/A₀) − 1)，截面平均流速为 Q/A。按 YAML 的每段 gamma_profile 计算阻力，v5 直接使用已给定的系数。采用 MUSCL 有限体积和两阶段更新，CFL 0.9。两段相接处匹配总压，三通按特征量、守恒及压力关系作迭代求解。
3. v3 遵循上游代码 `radius_slope × (i−1) × dx + Rp` 与变径源项条件。v4 和 v5 使用配置中已经换算的等阻力半径。v5 开启三通分叉局部损失，按两端切向及 3/4 夹角投影计算，多个供流分支按正向流量加权。闭塞采用两侧独立特征条件，封闭面质量通量为零。边界旁的有限体积单元更新后可以有微小流量。
4. 元数据列出 `openbf-clot.patch` 与 `openbf-junction-loss.patch` 的文件名和 SHA-256，公开求解输入未带这两份补丁或完整作者运行脚本。多供流端投影和封堵更新是本地重建。未运行作者定制 Julia 环境，不能把误差归因于单一补丁。
5. 每周期取 101 个时间检查点，所有计算段中点的连续周期压力 RMSE 最大值小于 0.2 mmHg 即收敛，最多 30 周期。文件 `SI` 维度为 [101, 计算段, 5, 4]，末轴为 Q、P、u、A，单位依次为 m³/s、Pa、m/s、m²。每个 NPZ 还含真实采样时间 t、标签 labels、各周期误差与步数 cycles、分叉设置 loss、输入及 DLL 摘要 digests。
6. [compare.py](../src/compare.py) 先核对 YAML 标签和元数据，按 part_of 或拆分后缀归组，再用 graph.json 的 samples.offset / count 对齐公开点。缺如段的零占位剔除，闭塞的两侧均保留。每段比较 1、round(M/4)、round(M/2)、round(3M/4)、M 五个单元，取第 0 至 99 帧，去除重复周期端点。没有移动相位、拟合幅值、重新归一化曲线或筛除低流量血管。
7. 与原方公开单位一致，压力换算为 Pa / 133.322，收敛检查沿用上游常量 133.332。每项整体相对 L² 为 100 × ‖本地 − 原方‖₂ / ‖原方‖₂，分母为零时留空。RMSE 与最大绝对差保留物理单位。CSV 的 station 从 1 计，frame 从 0 计。HTML 用 Float32 展示原值和残差，CSV 及复算数组的计算为双精度。
8. [verify.py](../src/verify.py) 从保存的数组独立重算总体指标，并核对最大误差时刻和位置。用本机 Chromium 打开报告，逐一切换 32 个工况和四种指标，128 个最大绝对误差定位均与数据一致。390 像素宽度时检查了页面宽度和相位滑杆。

## 三维资料的使用界限

[原始壁面](../inputs/cfd/surfaces/wall.glb) 有 242,682 个顶点。CFD v2 元数据记录 D3Q19 格子玻尔兹曼求解、0.075 mm 格距和 3 个周期。对外导出的体速度场为 0.5 mm 重采样，142 × 127 × 70，每个体素三个速度分量，10 个相位，另有均值场。没有完整的原生计算格点历史。两套流线对应收缩峰值与平均场。粒子文件含 100 帧 × 100,000 条轨迹，绘制时应按 respawn 标记断开重入点。

[边界文件](../inputs/cfd/caps.json) 的 3 入 28 出均有每周期 400 个流量和压力样本。入口给定一维流量和 Womersley 剖面，出口使用原方 Thevenin 关系 P(t) = P₁ᴅ(t) + Rᵈ[Q(t) − Q₁ᴅ(t)]。记录的计算输出不应直接当成另一次求解所需的全部入口剖面或出口参考时序。

壁面包含 100 帧 WSS、TAWSS、OSI、周期平均压力和分区。原方 TAWSS 与逐顶点对 100 帧 WSS 直接取算术平均有小幅差异，中位绝对差为 0.00133 Pa，95 分位为 0.11381 Pa，最大为 1.10177 Pa。现有文件不足以确定该差异的成因，保留两者，未改写原值。
