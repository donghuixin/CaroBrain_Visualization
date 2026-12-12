# 摄像头脉搏（rPPG）演示

纯前端页面：用前置摄像头从面部肤色的微小变化估计心率。人脸检测和信号处理都在浏览器本地运行，视频不上传。仅用于研究演示，不是医疗器械。

## 运行

摄像头只在 https 或 localhost 下可用。在仓库根目录执行：

    python -m http.server 8000

然后打开 `http://localhost:8000/rppg/`。网址参数：`?lang=en` 英文界面；`?roi=center` 跳过人脸检测，改用画面中央的固定区域。

## 处理流程

1. MediaPipe BlazeFace 每 3 帧检测一次人脸，取人脸框中部（脸颊、鼻、前额下部）作为取色区域。
2. 每帧把该区域缩到 32×32 求 RGB 均值，剔除过暗和过曝像素。
3. 按时间戳线性重采样到 30 Hz；采样中断超过 0.5 s 就清空缓冲，不跨缺口插值。
4. POS 算法（1.6 s 滑窗，重叠相加）提取脉搏波，再做 0.7–3 Hz 零相位带通。
5. 取最近 10 s，在 42–180 bpm 上以 0.5 bpm 步长求周期图，峰值即心率。
6. 置信度是峰值及其二次谐波 ±6 bpm 内的功率占比：≥ 0.6 高，≥ 0.4 中，其余低。低置信度时不更新读数。
7. RMSSD 由带通后波形的峰间期计算，只在置信度高且窗满 10 s 时显示。

## 已验证与未验证

- `node rppg/test/dsp.test.mjs`：合成肤色序列（脉搏幅度 0.4%，亮度扰动 2%，帧间隔不均匀）上，50–160 bpm 的估计误差不超过 2 bpm；只用绿色通道会被亮度扰动带偏；纯噪声时置信度为低。
- 无头 Chrome 加合成视频（72 bpm）端到端读数为 72 bpm。
- **两种算法都没有在真人和真实摄像头上测过，也没有和指夹或心电参考对比。**
- RMSSD 偏差大：30 fps 下对完全规则的合成脉搏仍读出十几到几十毫秒，只能看趋势。

## 神经网络方法：FacePhys

默认算法是 FacePhys，“算法”下拉框可切换到 POS（独立测试页也可用 `?method=pos`）。模型文件在第一次打开摄像头时才下载，加载失败会自动退回 POS。模型在浏览器里用 onnxruntime-web（WebAssembly，单线程）逐帧运行：每帧把整个人脸框缩到 36×36 送入，连同上一帧以来的时间间隔和 46 个状态张量，输出一个脉搏采样。之后的带通、心率和置信度计算与 POS 相同。设备算不过来时会跳帧，时间间隔随之加长。

- 权重来自 open-rppg 0.1.1 的 `FacePhys.rlap.weights.h5`（MIT），约 122 万参数。
- `models/facephys_rlap.onnx` 3.3 MB，初始状态 `facephys_rlap.state.bin` 2.0 MB。
- 转换脚本在 `tools/`：`make_torch_port.py` 把原模型的 Keras 后端从 JAX 换成 PyTorch（只改后端相关的几行），`reference_jax.py` 用原始 JAX 模型生成参考输出，`export_facephys.py` 导出 ONNX 并对照。
- 对照结果：90 帧随机输入（含不等的帧间隔），ONNX 与原始 JAX 输出的相关系数 0.9999996，最大绝对差 0.0066（输出幅度约 ±1.7）。差异应来自原模型卷积层的半精度设置，导出时改成了单精度。
- 无头 Chrome 加 72 bpm 合成视频：读数 72 bpm，能跟上 30 fps。**手机上的速度和真人效果没有测过。**

## 嵌入 CaroBrain 主界面

主界面底部中央、播放条上方有绿色的“RPPG心率同步”按钮（`embed.js`、`embed.css`，采集与估计逻辑在 `engine.js`）。点击后才请求摄像头，按钮原位换成一条半透明信息条：摄像头画面、心率和置信度、脉搏波形、状态与采样帧率，右端是“停止”。不会展开其他面板。测到中或高置信度的心率时写入 `window.caroPulse = {bpm, period}`，`viewer.js` 用这个周期推进心动相位，播放条显示“72 bpm · RPPG”；信号丢失 6 秒或点“停止”后恢复 60 bpm。默认算法 FacePhys，可用 `?method=pos` 改成 POS。

同步期间心动相位按真实经过的时间推进，播放速度锁定为 1×，所以每分钟的周期数等于测到的心率，渲染帧率低时也一样。手机上展开“显示设置”或“周期观测”时，按钮和信息条会移到另一侧，不与面板重叠。

实测心率只改变显示的心动周期时长。压力和流量曲线仍是通用一维模型的 1 秒解按时间缩放，没有按该心率重新求解。

摄像头采样和三维渲染在同一线程：渲染帧率过低时采样会断续。无头 Chrome 软件渲染下，颈动脉 CFD 视图（约 4 fps）能读出 72 bpm，完整头颈视图（约 2 fps）读不出。有硬件加速的设备上没有测过。

## 手机扫码

电脑上打开页面时，右侧会显示本页地址的二维码。手机扫码后在手机浏览器里打开同一页面，人脸检测和推理都在手机上完成。前提是页面部署在手机能访问的 https 地址；localhost 地址手机打不开，页面会给出提示。首次加载约 26 MB（两个 WebAssembly 运行库和模型），托管端开启压缩后会小很多。

## 第三方文件

- `vendor/ort/`：onnxruntime-web 1.22.0，MIT。
- `vendor/qrcode.js`：qrcode-generator 1.4.4，MIT。
- `models/facephys_rlap.*`：由 open-rppg（MIT，Kegang Wang）的 FacePhys 权重转换，许可见 `licenses/open-rppg.txt`。
- `vendor/mediapipe/`：@mediapipe/tasks-vision 0.10.14，Apache-2.0。
- `models/blaze_face_short_range.tflite`：MediaPipe BlazeFace 短距模型，Apache-2.0。
- POS：Wang, den Brinker, Stuijk, de Haan, “Algorithmic Principles of Remote PPG”, IEEE Trans. Biomed. Eng. 64(7), 2017。
