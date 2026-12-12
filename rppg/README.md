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
- **没有在真人和真实摄像头上测过，也没有和指夹或心电参考对比。**
- RMSSD 偏差大：30 fps 下对完全规则的合成脉搏仍读出十几到几十毫秒，只能看趋势。

## 神经网络方法（未接入）

页面预留了算法切换：`models/manifest.json` 的 `models` 非空时，会加载 `model.js` 并在下拉框里列出。目前清单为空，`model.js` 尚未编写。候选是 open-rppg（MIT）里的 FacePhys 权重（约 3.1 MB，Keras + JAX，36×36 输入，逐帧带状态），需要先转成 ONNX 才能在浏览器里用 onnxruntime-web 运行。

## 第三方文件

- `vendor/mediapipe/`：@mediapipe/tasks-vision 0.10.14，Apache-2.0。
- `models/blaze_face_short_range.tflite`：MediaPipe BlazeFace 短距模型，Apache-2.0。
- POS：Wang, den Brinker, Stuijk, de Haan, “Algorithmic Principles of Remote PPG”, IEEE Trans. Biomed. Eng. 64(7), 2017。
