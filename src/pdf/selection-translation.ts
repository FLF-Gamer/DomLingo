import type {
  CancelSessionMessage,
  TranslateBatchMessage,
  TranslateBatchResponse,
} from '../messaging/protocol';
import { splitPdfSelection, type PdfSelectionChunk } from './selection-chunks';
import { mapWithConcurrency } from '../translation/batching';

export interface PdfTranslationState {
  phase: 'translating' | 'completed' | 'stopped' | 'error';
  text: string;
  message: string;
}

type SendMessage = (message: TranslateBatchMessage | CancelSessionMessage) => Promise<unknown>;

export class PdfSelectionTranslation {
  private current: string | undefined;

  constructor(
    private readonly send: SendMessage,
    private readonly update: (state: PdfTranslationState) => void,
    private readonly getConcurrency?: () => Promise<number>,
  ) {}

  cancel(): void {
    const sessionId = this.current;
    this.current = undefined;
    if (sessionId)
      void this.send({ version: 1, type: 'CANCEL_SESSION', sessionId }).catch(() => undefined);
  }

  async translate(text: string): Promise<void> {
    this.cancel();
    if (!text.trim()) {
      this.update({
        phase: 'error',
        text: '',
        message: '这个区域没有可提取的文字。扫描件和图片暂不支持，请选择带文字层的 PDF。',
      });
      return;
    }
    let chunks: PdfSelectionChunk[];
    try {
      chunks = splitPdfSelection(text);
    } catch (error) {
      this.update({
        phase: 'error',
        text: '',
        message: error instanceof Error ? error.message : '无法处理选区，请缩小选区。',
      });
      return;
    }
    const sessionId = `pdf-${crypto.randomUUID()}`;
    this.current = sessionId;
    let translatedText = '';
    let inFlight = 0;
    let failed = false;
    let nextToShow = 0;
    const ready = new Map<number, string>();
    this.update({ phase: 'translating', text: '', message: '正在翻译选区…' });
    try {
      const concurrency =
        chunks.length > 1 && this.getConcurrency ? await this.getConcurrency().catch(() => 1) : 1;
      await mapWithConcurrency(chunks, concurrency, async (chunk, index) => {
        if (this.current !== sessionId || failed) return;
        inFlight++;
        try {
          const segmentId =
            chunks.length === 1 ? 'pdf-selection-text' : `pdf-selection-text-${index}`;
          const response = (await this.send({
            version: 1,
            type: 'TRANSLATE_BATCH',
            payload: {
              sessionId,
              requestId: `${sessionId}-${index}`,
              generation: 0,
              blocks: [
                {
                  id: 'pdf-selection',
                  context: '',
                  segments: [{ id: segmentId, text: chunk.text }],
                },
              ],
            },
          })) as TranslateBatchResponse | undefined;
          if (this.current !== sessionId || failed) return;
          if (!response?.ok)
            throw new Error(
              response && 'message' in response
                ? response.message
                : '扩展后台没有响应，请重新加载扩展。',
            );
          if (response.result.failedIds.length)
            throw new Error('模型没有返回完整译文，请重试或缩小选区。');
          const translated = response.result.translations.find(
            (item) => item.id === segmentId,
          )?.text;
          if (!translated?.trim()) throw new Error('模型没有返回完整译文，请重试。');
          ready.set(index, translated);
          if (index !== nextToShow) return;
          while (ready.has(nextToShow)) {
            const next = ready.get(nextToShow)!;
            ready.delete(nextToShow);
            if (nextToShow === 0) translatedText = next;
            else {
              const before = translatedText.trimEnd();
              const after = next.trimStart();
              const separator = chunks[nextToShow]!.paragraphBreakBefore
                ? '\n\n'
                : /[\x21-\x7e]$/u.test(before) && /^[\x21-\x7e]/u.test(after)
                  ? ' '
                  : '';
              translatedText = before + separator + after;
            }
            nextToShow++;
          }
          const completed = nextToShow === chunks.length;
          this.update({
            phase: completed ? 'completed' : 'translating',
            text: translatedText,
            message: completed ? '翻译完成' : `正在翻译 ${nextToShow}/${chunks.length}…`,
          });
        } catch (error) {
          failed = true;
          throw error;
        } finally {
          inFlight--;
        }
      });
    } catch (error) {
      if (this.current !== sessionId) return;
      if (inFlight > 0) this.cancel();
      this.update({
        phase: 'error',
        text: translatedText,
        message: error instanceof Error ? error.message : '翻译失败，请重试。',
      });
    } finally {
      if (this.current === sessionId) this.current = undefined;
    }
  }
}
