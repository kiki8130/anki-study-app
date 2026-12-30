export function formatStudyDuration(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  if (totalSec < 60) return `${totalSec}秒`;
  const min = Math.floor(totalSec / 60);
  if (min < 60) return `${min}分`;
  const hour = Math.floor(min / 60);
  const remMin = min % 60;
  return remMin > 0 ? `${hour}時間${remMin}分` : `${hour}時間`;
}

export function formatDateTime(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const h = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${y}/${m}/${day} ${h}:${min}`;
}

export function formatShortDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function stripHtml(text: string): string {
  return text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function cardStateLabel(state: number): string {
  switch (state) {
    case 0:
      return '新規';
    case 1:
      return '学習中';
    case 2:
      return '復習';
    case 3:
      return '再学習';
    default:
      return '不明';
  }
}

export function noteTypeLabel(noteType: string): string {
  switch (noteType) {
    case 'basic':
      return '基本';
    case 'bidirectional':
      return '双方向';
    case 'cloze':
      return '穴埋め';
    case 'image_occlusion':
      return '画像穴埋め';
    case 'multiple_choice':
      return '選択問題';
    case 'typing':
      return '入力回答';
    default:
      return noteType;
  }
}
