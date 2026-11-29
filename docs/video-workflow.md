# 固定的定位、返修与生产入口

在仓库根目录运行 `.venv/bin/python scripts/video_workflow.py --help`。
这是给人和 Agent 共用的本地 CLI，不需要另写一份项目专用 Python 工具。
剧本仍用原来的 `lines` / `scenes[].lines` 协议；不改场景结构，不改 RoleTone 评分及替换规则。
配置、候选、报告、指纹都放 `draft/` 等已忽略目录，不需要提交 Git。

**新篇的对白基准是一个背景、两人同框、交替突出说话者。** 在连续场景的 `characters` 里保留两人和固定站位，不因换人说话切镜、挪人或换背景。只有观众需要看清一个反应、动作或道具时才偏离这个双人镜头，节拍结束回到原布景。不要给整篇对白和所有演员批量写 `"focus": "neutral"`，那会明确关闭说话人区分。

## TTS 环境配置与远程 GPU

TTS 客户端、剧本合成和 `workflow init` 读取仓库根目录 `.env`，与命令运行目录无关。
优先级是显式 CLI 参数 > 进程环境变量 > `.env` > 原有默认值；未设置 `TTS_PROVIDER` 时仍须明确指定后端。

```dotenv
TTS_ENABLED=true
TTS_PROVIDER=fishspeech
TTS_API_BASE_URL=http://127.0.0.1:8002
TTS_LOCATION=auto
TTS_MODEL=s2-pro
TTS_API_KEY=你的密钥
TTS_LANGUAGE=ja
```

上面的地址用于本机服务或端口转发；远程服务器地址只填写在本地 `.env` 中，不硬编码到源码或文档示例。
URL 可包含末尾的 `/fishspeech`。
`TTS_LOCATION=auto` 将显式 loopback 地址视为本机，其他主机视为远端。
通过 SSH 隧道/端口转发连接远端 GPU 时，即使 URL 是 localhost，也要设置 `TTS_LOCATION=remote`。
`workflow init` 和最终渲染器也接受 `--tts-location auto|local|remote`；`local` 仅接受 loopback URL。
健康检查、单句、批量及音频下载都携带 Bearer 鉴权；密钥只在运行时读取，不写入工作流或音频记录。
Fish 兼容 `FISH_TTS_API_KEY` 作为备用密钥。服务请求直接连接，不使用系统 HTTP 代理。
`TTS_ENABLED=false` 阻止新语音生成，仍允许健康检查、音频审计和已有音频复用。

`TTS_MODEL` 是音频指纹中的模型身份声明，不会让服务端切换权重。
目前 Fish 的克隆接口没有 `model` 或 `language` 字段：语言由输入文本决定，`TTS_LANGUAGE=ja` 不会转换文本；
Qwen 则把 `ja` 映射成 `Japanese`。切换后端时，对应的 URL、模型和密钥不会从另一后端继承。

配置完成后，可直接检查服务：

```bash
.venv/bin/python -m my_tts.cli fish health --timeout 10
```

`synthesize_script.py --script ...` 可省略环境中已配置的后端、URL 和模型参数。
`workflow init` 将当时解析出的后端、URL、模型、实际位置 `tts.location`（及 Qwen 语言）固化到工作流文件；后续修改 `.env` 不会重定向旧工作流。
旧工作流未写 `tts.location` 时按 URL 自动判断；旧的隧道配置须在该工作流的 `tts` 对象内补 `"location": "remote"`。
返修的 `create --config` 记录原生产基线，但 `generate` 仍使用自己收到的参数和环境；环境变化后须显式传入原配置的后端、URL、模型和生成参数。
新音频请求会先检查服务健康状态；CUDA 编译的第一次推理可能需要较长预热，可用 `--timeout 900`。
`loaded=false` 只说明服务可达、模型尚未加载，不能证明推理成功。首次请求期间健康检查也可能阻塞；等待当前请求并查看日志，不重复提交任务。

最终渲染器同样读取 `.env`，保留旧的进程变量 `TTS_ENGINE` / `TTS_URL` 作为兼容覆盖。
本机 TTS 仍执行健康检查、优雅关闭和 listener 检查；远端 TTS 保持运行，渲染时不发健康检查或 shutdown 请求，也不要求远端在线。
所有音频下载到本地并完成审阅后，即可在远端不可用时渲染或续渲染。两种模式都保留本机内存压力、临时磁盘和并发限制。
优先用 `video_workflow.py run --config ... --until render`，确保采用保存的后端、URL 和位置；直接调用渲染器则使用当前环境配置。
客户端源码也参与既有 WAV 指纹，因此升级后旧记录可能显示 `stale`；不会自动覆写旧音频或伪造迁移记录。

## 1. 从成片定位

```bash
.venv/bin/python scripts/video_workflow.py locate \
  --script draft/mcqueen_stay_with_you_script.json --at 01:23.5

.venv/bin/python scripts/video_workflow.py locate \
  --script draft/mcqueen_stay_with_you_script.json --text '明天'

.venv/bin/python scripts/video_workflow.py locate \
  --script draft/mcqueen_stay_with_you_script.json --speaker-id mejiro_mcqueen
```

时间是**成片播放器时间**，默认已包含 1 秒片头。句间空白归到前一句，并标记 `inGap`。
定位同时读取声音、字幕和带句子 ID 的画面。无字幕的笛声属于笛声那一行；一句话中间切画面不另算一句。
输出包括稳定 ID、台词、WAV 路径、起止时间、QC、生成记录和哈希是否仍匹配。
`qcMatchesAudio` 只说明报告匹配当前 WAV；参考音是否改变请用后面的 TTS 指纹审计。
多个筛选条件取交集；多个 `--line-id` / `--speaker-id` 各自取并集。

单条结果可加 `--video my-video/out/xxx.mp4 --clip /tmp/listen.wav`，导出前后各 1.5 秒的试听片段；不覆盖已有文件。
旧 MP4 必须配套它当时的时间轴，可用 `--timeline /path/to/timeline.json`；工具不能从视频反推出已丢失的句子 ID。
工作流 QC 可用 `--qc-report draft/xxx.workflow.work/audio_qc/qc_report.json` 指定。

插入新句子用 `new-id --prefix msw` 分配新 ID，不要重跑顺序编号把旧句子改号。工具检查重复 ID / 重复音频路径，但不会替你重写旧的项目构建器。

## 2. 只返修选中的句子或角色

```bash
.venv/bin/python scripts/video_workflow.py repair create \
  --script draft/mcqueen_stay_with_you_script.json \
  --line-id msw031 --work-dir draft/mcqueen_retry_01

.venv/bin/python scripts/video_workflow.py repair generate \
  --work-dir draft/mcqueen_retry_01 -- \
  --timeout 900 --batch-size 4 \
  --temperature 0.7 --top-p 0.8 --max-new-tokens 512

.venv/bin/python scripts/video_workflow.py repair compare --work-dir draft/mcqueen_retry_01
# 查看 comparison_report.json 并试听，再明确应用：
.venv/bin/python scripts/video_workflow.py repair apply --work-dir draft/mcqueen_retry_01
```

换整个人物的参考音后，把 `--line-id` 换成 `--speaker-id gold_ship` 即可。
`create` 只建立选中句子的候选工作区；`generate` 不接触原 WAV；`compare` 不替换。
`apply` 继续调用已有的、哈希绑定的 `audio_qc compare --apply`，备份被替换的原 WAV。
**不提供强制绕过 RoleTone 的自动替换**：原音频分高时，新候选可能被保留而不应用；以比较报告的实际决定为准。
原剧本、原音频或候选字节变了，会拒绝使用过期比较。再试一轮用新的工作目录。

需要调整台词/情绪时，给 `create` 加 `--patch draft/fixes.json`：

```json
{
  "msw031": {
    "spokenText": "[soft tone]今度は、私の言葉を聞いてください。",
    "subtitleJa": "今度は、私の言葉を聞いてください。",
    "subtitleZh": "这一次，请听听我的话。"
  }
}
```

只在候选真正应用后，才把对应编辑合回原剧本；没通过的候选不改原台词。不修改其他角色 WAV。
纯字幕修改直接改原 JSON，然后 Director → 字幕预检 → 预览 → 渲染，无需走音频返修。
应用后必须重做 QC / Director / 预览；声音时长变化会重排后续时间轴。

## 3. 音频指纹与旧音频迁移

现在每个新生成的 `a.wav` 都有 `a.wav.tts.json`，逐句落盘，记录：

- 实际提交文本（包含最终 Fish 标记）、角色；参考音 SHA-256 和参考文本。
- 后端、操作者指定的模型版本、生成参数、客户端代码指纹、请求模式。
- 输出 WAV SHA-256、生成时间、端点及参数记录。

模型版本通过 `--model-id` 声明，**不是自动读取或校验服务端权重**。换权重、服务端默认参数或实现时，须更新这个版本号；没有版本号的音频不宣称已完整验证。

用生成时相同参数审计（不联系 TTS，不改音频）：

```bash
.venv/bin/python scripts/synthesize_script.py \
  --script draft/mcqueen_stay_with_you_script.json \
  --batch-size 4 --temperature 0.7 --top-p 0.8 --max-new-tokens 512 \
  --audit --audit-output /tmp/audio-cache.json
```

状态为 `missing`、`fresh`、`unverified`（旧音频/信息不完整）、`stale`（输入变了）、`modified`（WAV 被外部替换）、`accepted`（已审阅的返修候选）。
只改字幕不触发 TTS 过期。指纹不匹配会停下，不会静默复用，也不会自动整片重做。
旧项目明确决定继续保留原音频时，可加 `--reuse-unverified`；仍保留“未验证”状态，不伪造历史。此参数不能跳过已知过期或外部修改的音频。

返修可使用不同采样参数。已有生成记录时会记住原生产配置；旧项目建议在 `repair create` 时加 `--config draft/xxx.workflow.json`。
通过比较、明确应用后，工具同时保存“实际候选参数”和“本次审阅所接受的原生产请求”，避免下一次继续流程又把已接受的候选当作过期；之后再改文本、参考音或生产参数，仍然失效。

## 4. 字幕预检与按 ID 预览

先运行 Director 更新时间轴，再执行：

```bash
.venv/bin/python scripts/video_workflow.py subtitles \
  --script draft/mcqueen_stay_with_you_script.json --output /tmp/subtitles.json

.venv/bin/python scripts/video_workflow.py preview \
  --script draft/mcqueen_stay_with_you_script.json \
  --line-id msw001 --line-id msw036 --output /tmp/mcqueen-stills
```

预检在 Chromium 中测量与成片**共用的字幕组件和字体**，报告实际换行、越界、末行过短、行数过多、遮挡上部画面、中文字幕混入假名和疑似 TTS 标记。
这些是复核提示，不自动改译文或断行。文化称呼、翻译正确性、人物遮挡是否合理仍由人/Agent 看图判断。
预览自动计算 60fps + 1 秒片头后的帧号，最小资源打包一次，串行生成 1/4 尺寸 PNG。不启动完整视频渲染。

新建工作流默认写入 `"presentation": "vn"`。片头借用首镜，字幕采用游戏对白样式。人物姓名居中放在左下短横线上方，正文向右缩进，日文在上、中文在下，两者使用同字号的白色粗字和深色描边。同场景同一角色连说两句时，150 ms 以内的停顿保留姓名和横线，正文按各自的语音时码切换。自动预览包含片头，并在首次连句的句末、间隔和下一句开头取帧。

给现有剧本单独制作这一版，可在 `director.py build` 加 `--presentation vn`，另取 `--project` 输出。旧配置沿用原片头和字幕，新建配置也可以显式选 `--presentation classic`。双人对话的明暗交接由独立的 `--dialogue-focus` 控制。

## 5. 一套参数贯穿流程，两个明确检查点

```bash
.venv/bin/python scripts/video_workflow.py init \
  --script draft/mcqueen_stay_with_you_script.json \
  --output draft/mcqueen.workflow.json

.venv/bin/python scripts/video_workflow.py run --config draft/mcqueen.workflow.json
# TTS / QC 后暂停；读报告并试听，必要时先返修：
.venv/bin/python scripts/video_workflow.py approve --config draft/mcqueen.workflow.json --stage audio
.venv/bin/python scripts/video_workflow.py run --config draft/mcqueen.workflow.json
# Director / 字幕预检 / 预览后暂停；检阅图片：
.venv/bin/python scripts/video_workflow.py approve --config draft/mcqueen.workflow.json --stage visual
.venv/bin/python scripts/video_workflow.py run --config draft/mcqueen.workflow.json --until render
```

`init` 默认采用 batch=4、temperature=0.7、top-p=0.8、max-new-tokens=512，可编辑配置中的 `tts.args`。
旧音频要继续沿用，将 `--reuse-unverified` 加入这个数组；默认不替用户作此决定。
短音频/字幕警告需要查看后再 `approve ... --accept-warnings`，不改变 RoleTone 阈值；音频错误或评分失败不能批准。
预览默认覆盖首/中/末句、背景/人物布置发生变化的句子，以及所有字幕告警。
检查点保存在配置旁的 `.work/`，输入和报告有哈希绑定；变更后自动要求重新检查。不是素材管理系统，也不要求 Git 保存产物。
渲染只委托 `scripts/render_4k60.sh`，保持 **3840×2160、60fps、0.1 秒句间隔**，保留其内存、磁盘、本机 TTS 关闭和分块续渲染检查。远端 TTS 保持运行；这个工具不会自行重启 TTS。

这些命令负责机械执行和安全复用；从小说写出角色口吻、译文、服装及连贯场景，仍由 Agent 创作，不交给固定模板自动压缩。

## 6. 可选事件 CG：独立计划，不改剧本协议

CG 由带角色/场景参考的生图工具准备并人工审阅，不由 Director 自动生成。
在独立 JSON 中用稳定句子 ID 绑定闭区间，区间结束后自动恢复原立绘：

```json
{
  "schemaVersion": 1,
  "projectId": "Story_4k60",
  "shots": [{
    "id": "confession",
    "startLineId": "s062",
    "endLineId": "s066",
    "sceneId": "park_bench",
    "background": "park_promenade_day",
    "image": "draft/cg/confession.png"
  }]
}
```

`projectId` 指原剧本项目；图片路径与背景路径一样，以仓库根目录为基准，或用绝对路径。
每个覆盖句必须具有相同的 `sceneId` 和解析到相同文件的 `background`；嵌套剧本可从场景 `sceneId` / `id` 继承。
未知/重复句子 ID、倒序区间、重叠 CG、跨场景或跨背景会拒绝构建。程序只能验证场景声明，插画实际是否画对地点、服装、肢体仍要目视核对。

```bash
.venv/bin/python scripts/video_workflow.py init \
  --script draft/story_script.json --output draft/story_cg.workflow.json \
  --project Story_CG_4k60 --cg-plan draft/story_cg_plan.json
```

新配置的 `project` 可单独指定输出，保留原版视频；`cgPlan` 为可选项。继续沿用音频审阅 → 预览审阅 → 渲染流程。
CG 不改变任何配音/字幕/时间戳，覆盖时不再叠加或缩放旧人物立绘。CG 图片与计划参与视觉审阅指纹；修改它们要重新预览，但不触发 TTS。
正式预览会额外覆盖每个 CG 的前一句、首句、末句和后一句，检查切入/切回及字幕遮挡。

**只插几秒，不覆盖整句。** 用同一个 CG 计划，将顶层 `schemaVersion` 设为 `2`（旧版 Director 会拒绝而不是误把插镜铺满全句）。把起止句 ID 都设为目标句，加上相对于该句配音开头的毫秒偏移。例如两人说话时，只在提到杯子的那一拍给杯子 2.4 秒：

```json
{"id":"mug","startLineId":"s062","endLineId":"s062","sceneId":"office",
 "background":"trainer_office_morning","image":"draft/cg/mug.png","startOffsetMs":1600,"endOffsetMs":4000}
```

偏移是左闭右开；缺起点从句首开始，缺终点则保持到下一句（包括句尾短空白），都不写仍是原来的整句/跨句 CG。同句可插多张，但不能重叠；写出超出实配音的切点会报错，不会偷偷裁短。句内插图全幅显示，不继承底下双人镜头的裁切；切回时动作和取景沿用本句原来的时钟，不重启声音或字幕。预览按原句 ID 抽取每个切点的前后帧，以 `stills/preview.json` 列出的图片为准。改配音后重听切点，重新批准视觉；不要再直接改发布目录的 `timeline.json`。

只做画面工作的低层入口仍可用：

```bash
.venv/bin/python scripts/director.py build --script draft/story_script.json \
  --project Story_CG_4k60 --cg-plan draft/story_cg_plan.json \
  --width 3840 --height 2160 --line-gap-ms 100
```

删除 `cgPlan` / 不传 `--cg-plan` 即走原有立绘流程。既有脚本、音频指纹、Remotion 时间轴协议都不变。

## 7. 给一句对白里的角色加动作

在这一句的 `characters` 里，给实际做动作的人加 `motion`。说话的人和听的人都可以动。下面这句让真机伶念到“双人晚餐券？！”时才轻跳。

```json
{"speakerId": "curren_chan", "slot": "center_left", "motion": {"type": "jump", "startMs": 3440}}
```

- `jump` 先屈身，再轻跳、落地。适合突然认出礼物、听到好消息的瞬间。
- `sway` 让上身轻轻摆向一侧，再回正。脚留在原位，适合试探或撒娇。
- `nod` 让立绘微微下沉再回正，表现点头应声，也可以给正在听对方说话的角色。
- `tilt` 绕脚下向一侧微倾，停顿一拍再回正。适合探头偷看、装生气时侧过身。`sway`、`tilt` 和 `spin` 可以指定 `direction` 为 `left` 或 `right`，按观众看到的方向填写。
- `spin` 让整张立绘绕竖轴翻转一圈，半圈时看到镜像正面。适合角色得意地炫耀一下。服装有文字或醒目的不对称配饰时，近景通常用 `tilt` 更自然。

`startMs` 从本句配音开始计时，省略时从句首开始。可选的 `durationMs` 调整这一次动作的时长。每个角色每句可以做一次动作，时长会收在句末。先听实际配音，把动作放在触发反应的那个词上。情绪没有变化时留白。标注放在具体台词上，写在整场共用的人物列表里会随每句重演。

Director 会复用透明立绘，保留前后遮挡和原先的说话人高亮。事件 CG 覆盖整幅画面。动作只影响画面，原有配音可直接使用。分块渲染仅在动作或其他画面元素变化时逐帧绘制，停稳后的长对白继续复用静帧。

正式预览会给动作句另存静止、动作最大处和回位的画面。对照脚底和头顶余量、前景遮挡及字幕，再带声音看关键反应，确认起跳或回头的时机。

### 让漫画符号跟着角色

共享贴图库在仓库根目录的 `resource/manga_stickers/`，已加入 Git 忽略。Remotion 使用 `svg/` 中的矢量原图，`png/` 里是同名透明贴图，可以直接拖入剪辑软件。只做立绘动作的工程也可以独立打包。

在同一个角色上写 `emotionMark` 可以单独显示一个符号，也可以与一次动作错开。例如真机伶说“真无情！”时先侧过身，额角的青筋慢半拍才冒出来。

```json
{
  "speakerId": "curren_chan",
  "slot": "center_left",
  "motion": {"type": "tilt", "direction": "left", "startMs": 95, "durationMs": 680},
  "emotionMark": {"type": "anger", "startMs": 135, "durationMs": 910}
}
```

| 符号 | 适合的瞬间 |
| --- | --- |
| `anger` 额角青筋 | 假装生气、被戳中心思，嘴上还在逞强 |
| `tears` 泪珠 | 眼里含泪或刻意装哭，配委屈的眼神 |
| `sweat` 冷汗 | 计划被识破，听者一时接不上话 |
| `surprise` 惊讶线 | 抬眼看见礼物，或突然听到对方变了声线 |
| `sparkle` 闪光 | 小得意、发现心动的东西 |
| `confusion` 乱线 | 还在琢磨刚刚发生了什么，过一拍才追问 |
| `heart` 爱心 | 撒娇得逞，或终于把喜欢说出口 |

每人每句可标一个符号。`startMs` 和 `durationMs` 取本句配音内的时间。符号短暂出现，停住后和背景一起复用静帧，退场时泪珠、汗滴微微下落，爱心上浮。静帧预览里 `.mark-` 文件可用来核对符号出现前、停稳和退场的位置。

默认位置根据透明立绘上部的可见轮廓估计。个别发型、耳饰或姿势会影响落点。在 `emotionMark` 里用 `x`、`y` 指定符号中心在可见立绘框里的位置（左上为 0，右下为 1，可超出边缘），`size` 指定正方形边长占可见身高的比例。贴眼泪时先看一帧近景，把起点放在下眼睑。制服和决胜服可分别微调。镜头切近、人物移动或被前景遮住时，符号跟随所属立绘。

一句对白留给一个主要反应就够了。哥哥递手帕时，可以让他安静说完，把冷汗给旁边装哭的真机伶。角色真正难过时，单独留住低下眼睛的表情，也能把情绪说清楚。

## 8. 在同一句对白中切到道具或听者

在台词的 `cameraCuts` 中按顺序写切镜。下面的镜头先让两人同框，说到手帕时切向手部，随后把视线交给听者。配音和双语字幕继续走原时间线。

```json
{
  "cameraCuts": [
    {"atMs": 700, "zoom": 2, "centerX": 0.59, "centerY": 0.66},
    {"atMs": 1900, "zoom": 1.8, "centerX": 0.33, "centerY": 0.31}
  ]
}
```

`atMs` 从本句配音开始计算。镜头到点直接切换，保持到下一个切点或该句结束，包含句后的短间隔。用 `"zoom": 1` 切回全幅。跨句延续同一近景时，在下一句的 `atMs: 0` 重复该构图。`centerX` 和 `centerY` 是全幅中的相对位置，左上角为零，默认都为 0.5。镜头靠近画边时会自动收进画幅。

镜头取自当前实际显示的立绘场景或事件 CG。先让观众看清两人的相对位置，再选台词里真正改变听者预期的词。需要看清听者时，可以在立绘场景给听者设 `focus: "neutral"`。用预览中每个切点前后的两张图检查视线、脸和道具有没有被字幕挡住。原图较小时，放大幅度受原画细节限制。正式渲染可以复用每个固定构图里的静帧。

### 双人对白的焦点

新建 `workflow init` 默认保存 `"dialogueFocus": "soft"`：两个不同的在场角色保持大小和位置，当前说话者正常亮度，听者略暗，在同一布景内用 160 ms 交接。旁白沿用同布景上一拍的焦点；新场景、全屏 CG 或不同站位不继承。明确写在句子或角色上的 `focus: "neutral"` 仍有效。没有两个可见角色时不会自动补人。

同一角色换表情时，可以在下一句的 `characters[].sprite` 选用对齐的表情图。两人仍在原来的位置、立绘画布显示尺寸也相同时，就会从上一句的亮度继续交接。比如训练员说“给，手帕”时，真机伶可以换成偷看的眼神，两人的明暗同时平滑转换。

喜欢旧版放大、高亮说话人的效果，建配置时可用 `--dialogue-focus classic`；旧配置不写该项、直接运行 Director 不加选项，也仍按旧版处理。只修画面时可向 `director.py build` 传 `--dialogue-focus soft`，给改版取独立 `--project`，复用原音频。建议先对同一段 20–40 秒的对白用同一音轨连看原版和改版，再决定是否重做全片。

### 给其他角色做表情差分

改编新篇时，先挑对白里值得看一眼听者的地方。查剧本中每个角色实际穿的服装和使用的原画，`ready` 列出已有 PNG，`requested` 给出每种表情对应的台词 ID。`missing` 列出还要准备的表情，`recipe` 为空表示这个姿势还没有登记。

```bash
.venv/bin/python scripts/director.py list-expressions --script draft/rice_shower_midnight_familiar_script.json
.venv/bin/python scripts/director.py list-expressions --speaker-id curren_chan
```

在台词上用 `expressions` 把在场角色的 ID 对应到表情名。下例中波旁说话，米浴听出自己的借口被看穿了。两人沿用场景的 `characters` 和站位。两个人也可以同时用 `glance`，Director 各自查找与其原画对应的 PNG。相邻台词继续同一表情就重复标注，省略时回到该句的基础立绘。既有剧本直接指定的 `sprite` 也可以继续使用。

```json
{
  "id": "rm010",
  "speakerId": "mihono_bourbon",
  "expressions": {"rice_shower": "pout", "mihono_bourbon": "glance"}
}
```

用到新姿势时，运行 `node scripts/expression_pack.mjs init --source 原立绘.png --crop X,Y,SIZE --recipe scripts/expression_recipes/新姿势.json`。每个姿势用一份配置，角色穿另一件衣服或被手遮住一只眼时，都从对应原画取脸。

1. `x`、`y`、`size` 是原画像素中的左上角和正方形边长。`init` 写入角色 ID、原图路径、成品目录，以及 `pout`、`glance`、`smile` 三条起始提示。按剧本和角色性格改写、增减这些提示。首次取脸可以留空 `regions`。例如米浴怯生生地偷看，波旁用同一表情名看向米浴时仍然神情镇定。[米浴制服配置](../scripts/expression_recipes/rice_shower_uniform.json) · [波旁制服配置](../scripts/expression_recipes/mihono_bourbon_uniform.json)
2. 运行 `prepare`，打开工作目录的 `reference.png`。按这张方图的像素坐标，用 `regions` 的多边形分别圈住眉眼和嘴。范围要同时覆盖新旧五官的位置，尤其是眉毛移动和闭眼时消失的睫毛。`feather` 控制边缘向内渐变的宽度，单位也是参考图像素。再次运行 `prepare` 可以在 `mask.png` 查看实际会替换的范围。
3. 用 ImageGen 的图片编辑功能，每次传入同一张 `reference.png` 和一份 `prompts/<表情名>.txt`。将选好的方图保存为 `edits/<表情名>.png`。对照原图看鼻尖、下巴、发梢和饰品。若位置偏了，重做这一张，再用 `build` 合回原画。输出 PNG 与原立绘同尺寸，沿用每个像素的原始透明度。

```bash
node scripts/expression_pack.mjs prepare \
  --recipe scripts/expression_recipes/seiun_sky_uniform.json --work-dir draft/seiun_expression_study_v1
# 将三张编辑结果放入工作目录的 edits/ 后执行
node scripts/expression_pack.mjs build \
  --recipe scripts/expression_recipes/seiun_sky_uniform.json --work-dir draft/seiun_expression_study_v1
```

`build` 默认写到配置的 `output`，下次查清单即可看到新表情。给现有套图补一张时，只在配置里加上这次的表演要求，准备这张编辑图，然后在 `build` 后加 `--only 表情名`。试做其他版本时可用 `--output` 指向单独的候选目录。已按台词点名的表情如果缺图，Director 会指出角色、姿势和台词 ID。正式生产的画面预览会抽查表情变化的台词。星云天空低头喝茶和抬眼追问分别用 `downcast`、`teasing`，可以按这两个切点检查眉眼有没有跳位。[星云天空制服配置](../scripts/expression_recipes/seiun_sky_uniform.json)
