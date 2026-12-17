import { describe, expect, it } from 'vitest'
import { selectLocalTools } from '../src/toolset.ts'

describe('per-task local tool selection', () => {
  it('keeps pure Q&A prompts down to web tools', () => {
    expect(selectLocalTools('minimax 2026 年中期业绩当中，上市开支是多少美元？')).toEqual({
      readFile: false,
      writeFile: false,
      listFiles: false,
      ocr: false,
      downloadImage: false,
      shell: false,
    })
  })

  it('enables OCR for image attachments', () => {
    const selection = selectLocalTools('看图回答。\n![附件 1](https://bench.test/a.png)')
    expect(selection.ocr).toBe(true)
    expect(selection.writeFile).toBe(false)
    expect(selection.shell).toBe(false)
  })

  it('enables file tools when the task asks for a text artifact', () => {
    const selection = selectLocalTools('求 19 与 23 的和，并把结果写入 answer.txt。')
    expect(selection.writeFile).toBe(true)
    expect(selection.readFile).toBe(true)
    expect(selection.listFiles).toBe(true)
    expect(selection.shell).toBe(false)
    expect(selection.downloadImage).toBe(false)
  })

  it('enables shell only for non-text artifacts', () => {
    expect(selectLocalTools('生成一份 PDF 报告并保存为 report.pdf。').shell).toBe(true)
    expect(selectLocalTools('生成一张图片并保存。').shell).toBe(true)
  })

  it('enables download_image for image-delivery tasks', () => {
    const selection = selectLocalTools('把这张头像下载保存下来：https://example.test/a.jpg')
    expect(selection.downloadImage).toBe(true)
  })
})
