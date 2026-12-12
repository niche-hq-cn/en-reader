# Build Changelog — 英语学习阅读器 v1.0.0

## 2026-11-30 桌面端

### 页面本地化
- 移除 mammoth / pdf.js 的 CDN 引用，改为 `libs/` 本地文件
- 下载并落盘：`mammoth.browser.min.js` 628 KB、`pdf.min.js` 313 KB、`pdf.worker.min.js` 1062 KB
- `CDN_BASE` 指向 `libs/`；校验 cdnjs/unpkg 残留引用为 0

### Electron 主进程
- 端口约定：页面 8795、离线翻译 8790、OCR 8791；固定端口以稳定 IndexedDB origin
- 单实例锁，二次启动只聚焦窗口；外部链接交给系统浏览器
- 子进程退出清理：主窗口关闭时终止翻译引擎与 OCR 进程
- 启动翻译引擎时注入 `NO_OPEN=1`，避免子进程自行弹出系统浏览器（原缺陷：会额外弹出 8790 页面）

### electron-builder 配置
- `win.target` 由 `portable` 改为 `nsis`（用户需要正式安装包）
- NSIS：非一键安装、可选目录、桌面 + 开始菜单快捷方式、卸载保留 appData
- 新增 `win.signAndEditExecutable: false` —— 修复 Windows 上 electron-builder 调用 wine 导致 `spawn UNKNOWN` 构建失败
- `asar: false`，保证引擎与 OCR 二进制以真实文件形式存在、可被子进程执行

### 构建踩坑
- OCR 首次 PyInstaller 打包因 Windows 路径过长失败（`ort_flatbuffers_py\fbs\...`），改用 `subst X:` 缩短路径后成功
- 冒烟测试曾误判：8790/8791 被前次残留进程占用，主进程按"已运行"跳过自启；用端口偏移版 `test-main.js` 复核，OCR 自启链路正常，翻译引擎端口在 `server.js` 内硬编码（不影响正式包）
- 正式包已确认不含 `test-main.js`

## 2026-11-30 Android 端

### 工程
- 无 Gradle 构建：aapt2 compile/link → javac → d8 → zip 合并 → zipalign → apksigner
- SDK 组件取自腾讯云镜像（`platform-35_r01.zip`、`build-tools_r34-windows.zip`），因 sdkmanager 在线安装报 `Failed to find package 'platform-tools'`
- JDK 17（清华镜像 `OpenJDK17U-jdk_x64_windows_hotspot_17.0.21.1_2.zip`）

### 外壳
- 包名 `com.kelin.enreader`，minSdk 21 / target 35
- assets 直接复用桌面版本地化后的 `web/`（190 文件，16.9 MB），**页面来源与桌面端完全一致，不使用旧手机版 HTML**
- 自实现 `shouldInterceptRequest` 从 assets 取流并补齐 MIME / CORS / no-cache 头，配合虚拟源 `https://appassets.androidplatform.net/`，解决 `file://` 下 IndexedDB 与 Worker 失效问题
- 外链 http/mailto/tel 交给系统浏览器；处理返回键、alert/confirm、onReceivedError、lifecycle

### 构建踩坑（均已修复）
1. 首次 `apksigner 失败`：脚本未创建 `out\dex` 目录，d8 报 `输出必须为 .zip/.jar 或已存在的目录` → 先建目录再 d8
2. 7za 向已存在 apk 追加 `classes.dex` 报错 → 改用 Python zipfile 追加，条目校验 193 项（含 resources.arsc、AndroidManifest.xml、classes.dex、190 assets）
3. zipalign 对 Python 追加后的包报 `WARNING: header mismatch` → 由 zipalign 重排后 v1/v2/v3 签名校验全部通过
4. adb 安装验证无法进行：应用宝引擎 5555/15118 端口 adb 握手 offline，安装通道仅支持商店收录应用

## 未完成事项
- APK 运行时（WebView 渲染）实机验证：需用户拖入模拟器或手机安装后复核
*（内容由AI生成，仅供参考）*


---

# v1.0.1 — 2026-12-01 修复 Android 无法导入文件

## 缺陷现象
手机 / 平板安装 APK 后，进入"文件夹"点【📄 导入文件】完全无反应，系统文件选择器（SAF）不弹出；词根词缀库导入 `.json`、OCR 缓存导入同样失效。桌面端一切正常。

## 根因定位
- 页面侧无问题：`#file-input` 无 `accept` 限制，`FolderView.importDoc()` 在用户手势内同步调用 `input.click()`，逻辑正确。
- 根因在 Android 外壳：`MainActivity` 的 `WebChromeClient` 未重写 `onShowFileChooser`。
  Android WebView 中 `<input type="file">.click()` 必须由 `onShowFileChooser` 接管并 `startActivityForResult` 唤起系统选择器；未实现时该请求被静默丢弃 —— 表现即为"点了没反应"，且不抛任何 JS 异常。

## 修复内容（`java/com/kelin/enreader/MainActivity.java`）
1. 新增 `import android.webkit.ValueCallback;`
2. 新增字段 `private static final int REQ_FILE_CHOOSER = 4101;` 与 `private ValueCallback<Uri[]> mFilePathCallback;`
3. 在 `WebChromeClient` 内重写 `onShowFileChooser`：
   - `params.createIntent()` + `CATEGORY_OPENABLE` 唤起 SAF
   - `MODE_OPEN_MULTIPLE` 时附加 `EXTRA_ALLOW_MULTIPLE`，支持多选文件
   - 复用前先回调上一个未完成的 callback，避免句柄泄漏
   - 唤起失败时 Toast 明示原因，而非静默失败
4. 重写 `Activity.onActivityResult`：用 `WebChromeClient.FileChooserParams.parseResult()` 把选中 Uri 回传页面；**取消选择时同样回调 null**，否则页面 input 会锁死，后续点击永久失效

## 受益入口
- 文件夹 → 📄 导入文件（pdf / docx / txt / html）
- 词根词缀库 → 导入 .json（`#rl-file`）
- OCR 缓存 → 导入备份 .json（`#ocr-cache-file`）

## 构建与校验
- 版本：versionCode 2 / versionName 1.0.1；包名 `com.kelin.enreader` 不变，签名密钥沿用 `debug.keystore`，可直接覆盖安装旧版
- 构建链：aapt2 link → javac（11 class）→ d8 → zipfile 合并 dex → zipalign → apksigner
- 签名校验：v1 / v2 / v3 全部通过（`Verifies`）
- 产物 6.41 MB；assets 190 条目、`index.html` 704.2 KB（电脑版页面，未使用旧手机版）
- dex 静态校验：`onShowFileChooser` / `onActivityResult` / `REQ_FILE_CHOOSER` / `mFilePathCallback` 均存在

## 遗留说明
- 本机模拟器 adb 通道仍不可用（应用宝安卓引擎不接受本地自建 APK，adb 无在线设备），本次修复未做实机回归，需在真机/平板上验证：点【导入文件】应立即弹出系统文件管理器并能选中 PDF 正常解析
- 构建脚本内置的 `rmtree`/`os.remove` 已移除，改为带时间戳的独立输出目录，符合本机不可恢复删除管控
*（内容由AI生成，仅供参考）*

---

# v1.0.2 — 2026-12-01 修复「原版 PDF」三个致命缺陷

## 缺陷现象（用户真机截图反馈）
在 APK 内打开 PDF、切到「原版 PDF」后出现：
1. **展示不全**：页面左侧文字被裁掉（行首单词丢失），底部横向滚动条只在中间一段，左侧内容无论如何滑动都看不到；
2. **大小无法调整**：点缩放 `+ / −` 无反应，数值停在 140%，观感上像按钮失效；
3. **闪退**：页数较少的文档正常，加载 100 页以上（反馈样本 151 页）时应用直接退出。

## 根因定位
| 问题 | 根因 | 代码位置 |
|---|---|---|
| 左侧被裁、滚动异常 | 容器 `.pdf-original-container` 用 `display:flex; align-items:center` 做居中。子项（页）比容器宽时，flex 居中会让内容**向左右两侧同时溢出**，左侧超出的部分位于负坐标区，`overflow` 滚动条起点不覆盖它，因此永远滚不到 | CSS `.pdf-original-container` |
| 缩放无效 | `changePdfZoom / resetPdfZoom` 直接调用 `renderContent()`，即**重新读 IndexedDB → 重新 open 整本 PDF → 重建全部页面**。百页文档这一步要数十秒，期间界面无任何反馈，用户以为按钮坏了；同时 `_pdfScale` 硬编码默认 `1.4`（140%），手机屏宽必然超宽 | `changePdfZoom` / `resetPdfZoom` |
| 百页闪退 | 渲染循环对**全部页** eager 创建 canvas（单页约 833×1178 像素）并叠加文本层，151 页约需 1.4 GB 位图，WebView 必然 OOM；Manifest 也未申请大堆 | `renderPdfOriginal` 的逐页 for 循环 |

## 修复内容（`assets/index.html` + `AndroidManifest.xml`）

### ① 布局：不再居中裁切，超宽可横向滚动
- `.pdf-original-container` 改为 `align-items:stretch` + `width:max-content` + `min-width:100%`，容器宽度＝最宽页宽度，页面用 `margin:0 auto` 居中；超出屏幕时由 `.reader-content` 横向滚动，**左侧内容不再有负坐标溢出**
- `.pdf-zoom-bar` 改为 `align-self:flex-start` + `width:max-content` + `position:sticky; left:0`：横向滚动时缩放栏始终吸附在可视区左上角，按钮不会被推到屏幕外；新增 `_pdfSyncZoomBarWidth()` 在出现横向溢出时把栏宽锁定为可视宽度

### ② 缩放：改为增量缩放，不再重渲染整本
- 新增 `_pdfApplyScale(next)`：只按 `_pdfPageSize`（scale=1 基准尺寸）重算每页占位宽高 → 释放已渲染页的 canvas/文本层 → 只重绘可视区页 → 按锚点页还原滚动位置，缩放后**不重新读文档、不丢失页码**
- `changePdfZoom` 变为 ×1.2 / ÷1.2 的增量缩放，`_pdfScaleMode` 记为 `manual`
- 新增 `fitPdfWidth()`「适宽」按钮：按容器可视宽度自适应；`resetPdfZoom()`「1:1」固定 100%
- 进入原版视图时默认 **fit（适宽）**，不再硬编码 140%；`_pdfScaleMode` 随阅读进度持久化（`pdfScale / pdfScaleMode`），重开文档沿用上次选择

### ③ 渲染：虚拟化，只画可视区
- 进入视图时一次性创建**全部页占位**（只设宽高、不建 canvas），滚动条长度与总页数立即正确（151 页也能瞬开）
- `_pdfVisibleRange()` 计算可视区上下各约一屏缓冲、最多 8 页；`_pdfUpdateVisible()` 对进入范围的页调用 `_pdfRenderPage()`，离开范围的页调用 `_pdfReleasePage()` 释放 canvas、文本层与渲染任务（含 `task.cancel()` 与代次 `_pdfGen` 防竞态）
- 滚动事件用 `requestAnimationFrame` 节流驱动虚拟化，缩放 / 窗口尺寸变化后强制刷新可视页
- `_pdfProbePageSizes()` 后台探测各页真实尺寸（前 20 页尺寸一致即认定整本等尺寸提前结束），修正非同尺寸页的占位高度
- 保留既有能力：单词气泡双击收藏、OCR 徽标与按页识别、页码/印刷页码指示、滚动进度保存、扫描件与混合文档提示条
- OCR 元数据校正改为「所有页都真实渲染过一次后再写回」，避免虚拟化把未渲染页误判为「无文本层」而清空 `pageTextLayer`；OCR 缓存恢复提示条新增 2.5 秒自动结束（防重入），不再长期停留
- `AndroidManifest.xml` 增加 `android:largeHeap="true"`，把 WebView 位图可用堆上限抬高

## 构建与校验
- 版本：**versionCode 3 / versionName 1.0.2**，包名 `com.kelin.enreader` 不变，签名沿用 `debug.keystore`，可直接覆盖安装 v1.0.1
- 构建链：aapt2 link → javac（11 class）→ d8 → zipfile 合并 dex（193 条目 / assets 190 个）→ zipalign → apksigner
- JS 校验：内联脚本 2 段，`vm.Script` 编译**语法错误 0 段**；`renderPdfOriginal / _pdfApplyScale / _pdfRenderPage / changePdfZoom` 花括号配对均平衡；新增代码引用的 28 个函数全部存在定义
- 清单校验（aapt2 dump）：`versionCode=3`、`versionName=1.0.2`、`largeHeap=true`、minSdk 21 / target 35
- 签名校验：v1 / v2 / v3 全部 `true`（`Verifies`）
- 包内 `assets/index.html` 与工程源文件 SHA-256 一致，722,987 字节（`309da8df…f05b1`）
- 产物 6.41 MB，`EnglishReader_Android_v1.0.2.apk` SHA-256 `13abf803…ce3f6`
- 备份：改动前的 v1.0.1 原始文件保留在 `temp\build\apk\_backup_v101_20261201\`（index.html 721,057 / AndroidManifest.xml / MainActivity.java）

### 附带修正
- 恢复阅读位置由 `scrollTop = offsetTop - 20` 改为按 `getBoundingClientRect()` 相对可视区换算，不再依赖 `offsetParent` 究竟是 `#reader-content` 还是 `body`。百页文档恢复到第 100 页时，若两者不一致会出现"页码显示 100、画面停在第 1 页"的错位，此改法对两种 DOM 结构都成立

## 遗留说明与未实测部分
- 本机 adb 通道仍不可用（无在线设备），**三项修复均未在真机/模拟器上跑过回归**，以下需用户在手机上复核：
  1. 151 页文档进入原版视图是否仍闪退（虚拟化后单次最多 8 页 canvas，理论峰值下降 95% 以上，但 WebView 实际内存水位未实测）
  2. 缩放时透明文本层与 canvas 的对位精度（文本层与 canvas 共用同一 viewport 与 scale，坐标链路未改，理论上不引入新偏移，但未逐级截图比对）
  3. 横向滚动条是否覆盖全宽、左侧行首单词是否完整可见
- 若真机仍有残留问题，建议优先提供：设备型号 + Android 版本 + 文档页数 + 触发动作，便于定位是 WebView 版本差异还是内存水位
*（内容由AI生成，仅供参考）*
*（内容由AI生成，仅供参考）*
