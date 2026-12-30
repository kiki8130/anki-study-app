import { db, getAppSettings, saveAppSettings } from '../db/database';
import { createDeck, createNoteWithCards } from './dataService';

let seedInFlight: Promise<boolean> | null = null;

/**
 * 初回起動時のみ、大学受験向けの階層デッキ構造とサンプルカードを投入する
 * StrictMode 等の二重呼び出しでも重複投入されないよう排他制御する
 */
export async function seedSampleDataIfNeeded(): Promise<boolean> {
  if (seedInFlight) return seedInFlight;

  seedInFlight = (async () => {
    const settings = await getAppSettings();
    if (settings.seeded) return false;

    const existingDecks = await db.decks.count();
    if (existingDecks > 0) {
      await saveAppSettings({ seeded: true });
      return false;
    }

    // 投入直前に seeded フラグを立てて他コンテキストの同時投入を抑制
    await saveAppSettings({ seeded: true });

    // 化学
  const chem = await createDeck({ name: '化学', description: '大学受験 化学（理論・無機・有機）' });
  const organic = await createDeck({ name: '有機化合物', parentId: chem.id });
  const hydrocarbon = await createDeck({ name: '炭化水素', parentId: organic.id });
  const alkane = await createDeck({ name: 'アルカン', parentId: hydrocarbon.id });
  const alkene = await createDeck({ name: 'アルケン', parentId: hydrocarbon.id });
  const alkyne = await createDeck({ name: 'アルキン', parentId: hydrocarbon.id });
  const funcGroup = await createDeck({ name: '官能基', parentId: organic.id });
  await createDeck({ name: 'アルコール', parentId: organic.id });
  const aromatic = await createDeck({ name: '芳香族化合物', parentId: organic.id });
  const amino = await createDeck({ name: 'アミノ酸', parentId: organic.id });

  // 英語
  const eng = await createDeck({ name: '英語', description: '英単語・英熟語・文法' });
  const engWord = await createDeck({ name: '英単語', parentId: eng.id });
  const engIdiom = await createDeck({ name: '英熟語', parentId: eng.id });

  // 数学
  const math = await createDeck({ name: '数学', description: '重要公式・解法パターン' });
  const mathFormula = await createDeck({ name: '公式', parentId: math.id });
  await createDeck({ name: '解法パターン', parentId: math.id });

  // 物理
  const phys = await createDeck({ name: '物理', description: '力学・電磁気・波動・熱力学' });
  const mechanics = await createDeck({ name: '力学', parentId: phys.id });
  await createDeck({ name: '電磁気', parentId: phys.id });

  // サンプルカード投入（基本・双方向）
  await createNoteWithCards({
    deckId: alkane.id,
    noteType: 'basic',
    front: 'アルカンの一般式は？',
    back: 'CₙH₂ₙ₊₂（鎖式飽和炭化水素）',
    extra: '炭素間はすべて単結合。代表例：メタン CH₄、エタン C₂H₆、プロパン C₃H₈。',
    tags: ['化学', '有機', '基礎'],
  });
  await createNoteWithCards({
    deckId: alkene.id,
    noteType: 'basic',
    front: 'アルケンが臭素水（赤褐色）に加わるとどうなるか？',
    back: '付加反応を起こし、臭素水の赤褐色が脱色する。',
    extra: 'C=C二重結合の検出反応として重要。',
    tags: ['化学', '有機', '検出反応'],
  });
  await createNoteWithCards({
    deckId: alkyne.id,
    noteType: 'basic',
    front: 'アセチレン（C₂H₂）の工業的・実験室的製法は？',
    back: '炭化カルシウム（カーバイド CaC₂）に水を加える。',
    extra: 'CaC₂ + 2H₂O → Ca(OH)₂ + C₂H₂↑',
    tags: ['化学', '有機'],
  });
  await createNoteWithCards({
    deckId: funcGroup.id,
    noteType: 'bidirectional',
    front: 'カルボキシ基の示性式は？',
    back: '-COOH',
    extra: 'カルボン酸が持つ官能基。酸性を示す。',
    tags: ['化学', '官能基', '双方向'],
  });
  await createNoteWithCards({
    deckId: aromatic.id,
    noteType: 'basic',
    front: 'フェノールに塩化鉄(III)水溶液を加えると何色に呈色するか？',
    back: '赤紫色〜青紫色',
    extra: 'フェノール性ヒドロキシ基（-OHがベンゼン環に直接結合）の検出反応。',
    tags: ['化学', '芳香族', '呈色反応'],
  });
  await createNoteWithCards({
    deckId: amino.id,
    noteType: 'bidirectional',
    front: 'グリシン（最も単純なアミノ酸）',
    back: 'H₂N-CH₂-COOH',
    extra: '不斉炭素原子を持たず、光学異性体が存在しない唯一の基本α-アミノ酸。',
    tags: ['化学', 'アミノ酸', '双方向'],
  });
  await createNoteWithCards({
    deckId: amino.id,
    noteType: 'bidirectional',
    front: 'アラニン',
    back: 'H₂N-CH(CH₃)-COOH',
    extra: '側鎖がメチル基 -CH₃。不斉炭素原子を1つ持つ。',
    tags: ['化学', 'アミノ酸', '双方向'],
  });

  await createNoteWithCards({
    deckId: engWord.id,
    noteType: 'bidirectional',
    front: 'inevitable',
    back: '避けられない、必然的な',
    extra: 'It is inevitable that ...（〜は避けられない）',
    tags: ['英語', '頻出単語'],
  });
  await createNoteWithCards({
    deckId: engWord.id,
    noteType: 'bidirectional',
    front: 'accommodate',
    back: '収容する、適応させる、便宜を図る',
    extra: '名詞形: accommodation（宿泊施設、収容）',
    tags: ['英語', '多義語'],
  });
  await createNoteWithCards({
    deckId: engIdiom.id,
    noteType: 'basic',
    front: 'account for A',
    back: '① Aを説明する　② Aの割合を占める',
    extra: '長文読解・グラフ問題で超頻出の句動詞。',
    tags: ['英語', '熟語'],
  });

  await createNoteWithCards({
    deckId: mathFormula.id,
    noteType: 'basic',
    front: '三角関数の加法定理：sin(α + β) = ?',
    back: 'sin α cos β + cos α sin β',
    extra: '咲いたコスモス、コスモス咲いた。',
    tags: ['数学', '三角関数'],
  });
  await createNoteWithCards({
    deckId: mathFormula.id,
    noteType: 'basic',
    front: '点と直線の距離の公式（ax + by + c = 0 と点 (x₀, y₀)）',
    back: 'd = |ax₀ + by₀ + c| / √(a² + b²)',
    extra: '図形と方程式の最重要公式。分母のルート忘れに注意。',
    tags: ['数学', '図形と方程式'],
  });

  await createNoteWithCards({
    deckId: mechanics.id,
    noteType: 'basic',
    front: '力学的エネルギー保存則が成り立つ条件は？',
    back: '重力・弾性力などの保存力以外の力が仕事をしないこと。',
    extra: '垂直抗力のように常に運動方向と垂直な力は仕事をしないので保存される。',
    tags: ['物理', '力学'],
  });

    await saveAppSettings({ seeded: true });
    return true;
  })();

  return seedInFlight;
}
