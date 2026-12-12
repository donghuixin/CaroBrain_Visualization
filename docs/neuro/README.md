# CaroBrain · 脑血管与周期血流 v1

这里是 Blood 下可独立运行的本地研究预览。它与原有完整头颈图谱页面分开，未改动公开站点。默认入口为 [本地浏览器](http://127.0.0.1:8791/)。服务关闭后，在 Blood 目录执行以下命令。

```powershell
python -B tools/serve_neuro.py --version v1 --port 8791
```

仅监听本机，网页依赖均在本地。启动不需要运行分割或求解。按 Ctrl+C 可结束前台启动的服务。

## 怎么看

- **脑内全景 → 脑底动脉 → Willis 环** 在同一坐标系内切换镜头。左侧「连续修复」显示经过管径修整和交通支补绘的网络。「MRA 分割」可与增强前的分割对照，此时可单独显示弱信号细支。剖切沿模型高度进行。
- **右侧周期观测** 切换主要动脉，金色环定位采样区域。流量用橙色，压力用蓝色，两行各自按本段最小至最大值缩放。两条曲线横轴都是一秒，数值单位分别为 mL/s 和 mmHg。按住曲线或拖动下方心动相位，播放会暂停。倍速只改变回放时间。
- **颈动脉 CFD** 切换到独立病例 K012 左侧。默认全周期，上图显示一维颈总动脉分叉入口，下图显示局部中心线沿程流速，浅黄色为当前相位。两路径共用近端，拖动下图或滑杆可沿路径移动测量环。局部压力以 kPa 表示。切到收缩期或舒张期查看数据库两个原始工况，粒子此时沿各自稳态流线慢放。
- 拖动旋转，滚轮缩放，右键平移，双击聚焦。右下角提供自转、复位和沉浸显示。窄屏点「显示设置」或「周期观测」展开。

## 哪些是影像，哪些是模型

| 内容 | 依据与处理 | 解释范围 |
|---|---|---|
| 脑组织和分割血管 | [IXI Dataset](https://brain-development.org/ixi-dataset/) 的 IXI165-HH-1589，T1 和 TOF-MRA。互信息刚体配准，局部强度归一化、连通区生长、等值面与平滑 | 近似组织外形及显影血管。没有经人工临床分割核验 |
| 连续修复 | 由 MRA 三维骨架选取路径，去掉短回折，样条和距离场融合。对颈内动脉局部管径加先验，延长扫描下界约 11 mm，补绘两侧后交通支、前交通连接及短缺口 | 显示用假设。不能据此判断该受试者的 Willis 环是否闭合或用来定量测径 |
| 整周期流量与压力 | [Alastruey 等，2007](https://doi.org/10.1016/j.jbiomech.2006.07.008) 表 1 壁厚、Blood 本地 openBF 2.8.0 示例的拓扑、半径、弹性、血液、RCR 总阻力与顺应性、主动脉入口波形 | 自编频域线性一维求解。33 段包括主动脉及上肢供血段。使用文献网络，未拟合 IXI165 或 K012。不是 Neurosimulator 的 97 段解 |
| 脑内流动 | 按区域映射主干流量，按各段周期累计流量调节示踪，颜色按本段流量极值归一化。细支继承邻近主干，MRA 对照层只示意走向 | 仅表示相对变化。环标记对应观测区域，不是该三维截面上的实测值 |
| 颈部局部血流 | [Eulzer 等，Zenodo v2.0.1](https://zenodo.org/records/23593571)，左侧 K012 的流体网格、壁面、两工况和中心线。[配套论文](https://doi.org/10.1111/cgf.15081) | 该病例与 IXI165 独立。只在颈部显示压力驱动的视觉扩张。几何和物理边界没有跨受试者拼接 |

### 整周期计算

`wave.py` 在均匀弹性管段上求解线性连续性方程及动量方程。频域形式为 `dP/dx = -(R + iωL) Q`、`dQ/dx = -iωC P`。其中惯性 L = ρ/A，顺应性 C = A/(ρc²)，c² = Eh/(1.5ρr)，黏性项 R = 2π(γ+2)μ/A²。节点共压，带符号流量守恒。末端按 RCR 处理，近端阻抗 ρc/A，远端阻力为总阻力扣除近端阻抗。采用示例的 ρ = 1060 kg/m³、μ = 0.004 Pa·s。

入口采样排序后经保形插值，采用标准差 7 ms 的周期高斯滤波抑制数字化噪声。1 秒周期，60 次/分，64 阶谐波，256 个等间隔相位，保存每段入口、中点、出口。曲线显示中点，左颈总动脉显示出口。周期端点复用相位 0。与 104 阶、512 相位复算对照，同一采样时刻全网络最大差约 0.0167 mL/s 与 0.00176 mmHg。这是数值检查，不代表生理验证。

### 局部三维重建

原始 K012 速度场共用约 100 万个四面体。在同一网格上用一维左颈总动脉出口流量的归一化值 w(t) 构造 `u(t) = (1-w) u_dia + w u_sys`。按全局同一权重混合速度矢量。速度场重采样步长 0.215 mm，RK2 时间步 0.5 ms，导出步长 2.5 ms，跨周期连续示踪。全周期没有逐帧求解三维 Navier–Stokes，也未强制三维绝对流量与一维值一致。

中心线点速率和 WSS 用两个工况的标量混合近似。局部压力使用一维压力加 CFD 相对入口压差，原始压力及 WSS 按 Pa 解释。测量环按局部内接球半径绘制，压力归一化后最大显示半径增幅 9.5%，只作视觉强调，粒子按原固定流体域积分。屏幕上的剖切和显示形变不反馈给求解器。不可用于临床决策。

## 文件与版本

| 位置 | 保留内容 |
|---|---|
| `assets/source/IXI165`、`assets/source/openBF-2.8.0`、`assets/source/Eulzer-2.0.1-K012` | 共享原始输入。Eulzer-2.0.1 中的 K003 弯曲较大，仅留作输入对照，不向网页加载 |
| `src/assets/neuro` | 数据获取、配准、轮廓修复、求解、轨迹与验收脚本 |
| `assets/prepared/neuro/v1` | 三组 JSON 索引和二进制数据。brain 保存组织及原分割，traces 保存连续网络、骨架及周期解，flow 保存 K012 场与路径 |
| `config/neuro/v1.json`、`src/web/neuro/v1` | 版本配置、页面和渲染器，直接由本地服务读取 |
| `tools/serve_neuro.py` | 版本选择及只读资源白名单。Three.js 使用已有 src/web/node_modules/three |
| `_work/neuro_local`、`_backup/neuro_*` | 构建暂存和同名文件替换前的必要备份，均不对外提供 |

只改镜头时新建 `config/neuro/v2.json`，将 id 设为 v2，设置 `viewerVersion` 和 `dataVersion` 均为 v1，保留 cameras 等其余字段。只改界面则将 viewerVersion 改为 v2，在 `src/web/neuro/v2` 放三份前端文件。重建数据时才使用新的 dataVersion。不同版本可使用不同端口并行查看。版本号用 v 加数字。

### 核验和复算

```powershell
python -B tools/serve_neuro.py --version v1 --check
python -B -X utf8 src/assets/neuro/verify.py --version v1
python -B -X utf8 src/assets/neuro/wave.py
```

v1 检查通过。修复面由 102,991 顶点、205,998 三角面组成，单一连通分量，每条边恰有两个相邻面。检查未涵盖所有自相交和解剖拓扑。导出的左颈总动脉节点流量最大守恒误差为 4.77×10⁻⁷ mL/s。1,153 条时变轨迹的 134,094 个采样点全部通过原始体网格包含检查。

本机重建使用 conda Python 和项目内的 NumPy、SciPy、scikit-image、SimpleITK、nibabel、VTK、fast-simplification 与 PyYAML。已有源数据无需再次下载。仅在确实重建数据且暂存目录为空时依次运行下列命令。

```powershell
python -B -X utf8 src/assets/neuro/traces.py
python -B -X utf8 src/assets/neuro/transient.py
```

两者同时加 `--reuse-v1` 可复用既有脑组织和 K012 静态场，跳过配准和原工况流线计算。新数据先进入暂存目录，检查后按用途放入新版本。脚本拒绝覆盖已有构建文件。既有文件替换前须备份，不自动删除任何文件。

### 来源与许可

IXI Dataset 及其处理后的脑组织和血管几何遵循 [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/)。Eulzer、Richter、Probst、Hundertmark、Lawonn 的颈动脉数据遵循 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)，解压成员名与 SHA-256 见 K012 目录的 source.json。openBF 示例保留本地 Apache 2.0 LICENSE。本地页面的组织层次与镜头参考 [Neurosimulator](https://neurosimulator.ai/brain/#flow)，模型和计算由本地原始数据重新制作。
