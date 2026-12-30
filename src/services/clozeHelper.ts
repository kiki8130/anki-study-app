/**
 * Anki互換の穴埋め記法 {{c1::テキスト}} / {{c1::テキスト::ヒント}} の解析・レンダリング
 */
const CLOZE_REGEX = /\{\{c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\}\}/g;

export function extractClozeOrdinals(text: string): number[] {
  const nums = new Set<number>();
  let match: RegExpExecArray | null;
  const re = new RegExp(CLOZE_REGEX.source, 'g');
  while ((match = re.exec(text)) !== null) {
    const n = Number(match[1]);
    if (Number.isInteger(n) && n >= 1) nums.add(n);
  }
  return Array.from(nums).sort((a, b) => a - b);
}

export function renderClozeFront(text: string, activeOrdinal: number): string {
  const target = activeOrdinal + 1; // Card.ordinal は 0-indexed, c1 は 1
  return text.replace(new RegExp(CLOZE_REGEX.source, 'g'), (_all, numStr, answer, hint) => {
    const n = Number(numStr);
    if (n === target) {
      const display = hint && String(hint).trim() ? `[${String(hint).trim()}]` : '[...]';
      return `<span class="cloze-blank">${display}</span>`;
    }
    return String(answer);
  });
}

export function renderClozeBack(text: string, activeOrdinal: number): string {
  const target = activeOrdinal + 1;
  return text.replace(new RegExp(CLOZE_REGEX.source, 'g'), (_all, numStr, answer) => {
    const n = Number(numStr);
    if (n === target) {
      return `<mark class="cloze-answer">${String(answer)}</mark>`;
    }
    return String(answer);
  });
}
