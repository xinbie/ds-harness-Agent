/**
 * Per-task local tool selection. The bench toolbox is the same process for
 * every task, but sending every schema on every request costs tokens. Select
 * only what the prompt plausibly needs; web tools are decided separately by
 * the mounted web providers.
 *
 * Heuristics are deliberately conservative: artifact/read intents keep the
 * file tools, image attachments keep OCR, everything else stays a pure Q&A
 * toolset.
 *
 * @module @coridis/bench/toolset
 */

/** Local tool switches for one task. */
export interface LocalToolSelection {
  readonly readFile: boolean
  readonly writeFile: boolean
  readonly listFiles: boolean
  readonly ocr: boolean
  readonly downloadImage: boolean
  readonly shell: boolean
}

const IMAGE_ATTACHMENT = /!\[[^\]]*\]\(https?:\/\//i
const WRITE_INTENT = /写入|保存|生成|创建|导出|输出到|answer\.txt|write|save|create|generate|export/i
const READ_INTENT = /读取|打开.{0,6}文件|查看.{0,6}文件|read.{0,8}file|open.{0,8}file/i
const DOWNLOAD_INTENT = /下载|保存.{0,8}图片|头像|download.{0,12}image|save.{0,12}image/i
const NON_TEXT_ARTIFACT = /PDF|CSV|Excel|表格|图片|截图|图表|压缩|zip|docx|pptx|script|脚本|代码/i

/** Choose local tools for one task prompt. */
export function selectLocalTools(prompt: string): LocalToolSelection {
  const writeIntent = WRITE_INTENT.test(prompt)
  const readIntent = writeIntent || READ_INTENT.test(prompt)
  const image = IMAGE_ATTACHMENT.test(prompt)
  return {
    readFile: readIntent,
    writeFile: writeIntent,
    listFiles: readIntent,
    ocr: image,
    downloadImage: DOWNLOAD_INTENT.test(prompt),
    shell: writeIntent && NON_TEXT_ARTIFACT.test(prompt),
  }
}
