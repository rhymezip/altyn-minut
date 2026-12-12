import type { IconName } from '../components/Icon';
// Offline first-aid guide for bystanders. Plain, widely taught lay steps (ERC / Red Cross level).
// Must be reviewed by the team's medical adviser before the demo; Turkmen text needs a native proofread.
// Decision support only: every topic starts with "call the ambulance".

export type GuideTopicId = 'cpr' | 'choking' | 'bleeding' | 'stroke' | 'burns' | 'seizure' | 'fainting' | 'allergy';
type Lang = 'tk' | 'ru';

export interface GuideTopic {
  id: GuideTopicId;
  icon: IconName;
  title: string;
  callIf: string[]; // when to call the ambulance immediately
  steps: string[];
  dont: string[];
  note?: string;
}

type Text = Omit<GuideTopic, 'id' | 'icon'>;

export const GUIDE_ORDER: { id: GuideTopicId; icon: IconName }[] = [
  { id: 'cpr', icon: 'heartPulse' },
  { id: 'choking', icon: 'wind' },
  { id: 'bleeding', icon: 'droplet' },
  { id: 'stroke', icon: 'brain' },
  { id: 'burns', icon: 'burn' },
  { id: 'seizure', icon: 'activity' },
  { id: 'fainting', icon: 'alert' },
  { id: 'allergy', icon: 'bug' },
];

const tk: Record<GuideTopicId, Text> = {
  cpr: {
    title: 'Ýürek durmagy — YÝR',
    callIf: ['Adam jogap bermeýär we kadaly dem almaýar.'],
    steps: [
      'Howpsuzdygyna göz ýetiriň, adamy egninden silkip, gaty gürläň.',
      'Jogap bermese we kadaly dem almasa — tiz kömek çagyryň, telefony gürleýjä goýuň.',
      'Elleriňizi döşüň ortasyna goýuň, gollaryňyzy göni saklaň.',
      'Minutda 100–120 gezek, 5–6 sm çuňlukda basyň. Her basyşdan soň döşi doly galdyryň.',
      'AED getirilse, açyň we onuň sesli görkezmelerini ýerine ýetiriň.',
      'Brigada gelýänçä ýa-da adam oýanýança durmaň.',
    ],
    dont: ['Dem alyşy 10 sekuntdan köp barlamaň.', 'Basyşlaryň arasynda uzak arakesme etmäň.'],
    note: 'Okadylmadyk adamlar üçin diňe elleriň kömegi bilen YÝR ýeterlik.',
  },
  choking: {
    title: 'Bogulma (dem ýolunda zat)',
    callIf: ['Adam gürläp, ýöretläp ýa-da dem alyp bilmeýär.', 'Adam huşuny ýitirdi.'],
    steps: [
      'Soraň: «Bogulýarsyňmy?» Üsgürip bilýän bolsa — üsgürmegini dowam etsin.',
      'Üsgürip bilmese: öňe egdiriň we egin ýaglygyň arasyna aýanyň aşagy bilen 5 gezek güýçli uruň.',
      'Kömek etmese: arkasyndan gujaklaň, ýumrugyňyzy göbegiň ýokarsyna goýuň we 5 gezek içe-ýokary çekiň.',
      '5 urgy we 5 çekişi zat çykýança gezekleşdiriň.',
      'Huşuny ýitirse — tiz kömek çagyryň we YÝR başlaň.',
    ],
    dont: ['Agzyna görmän barmak salmaň.', 'Suw ýa-da iýmit bermäň.'],
    note: '1 ýaşa çenli çagada: garnyna basmaň — 5 arka urgy we iki barmak bilen döşe 5 basyş.',
  },
  bleeding: {
    title: 'Güýçli gan akma',
    callIf: ['Gan saklanmaýar ýa-da çüwdürim bolup akýar.', 'Adam gowşak, ýüzi agarýar.'],
    steps: [
      'Arassa mata bilen ýaranyň üstüne berk basyň we goýbermäň.',
      'Mata gana batsa, aýyrmaň — üstünden täzesini goýuň.',
      'Mümkin bolsa, şikesli eli ýa-da aýagy ýokary galdyryň.',
      'Adamy ýatyryň we ýyly saklaň.',
    ],
    dont: ['Ýara giren zady çykarmaň.', 'Basmagy gan durýança goýbermäň.'],
    note: 'Turniket diňe okadylan bolsaňyz we gan basyş bilen saklanmasa: ýaradan ýokarda goýuň we wagtyny ýazyň.',
  },
  stroke: {
    title: 'Insult — FAST barlagy',
    callIf: ['Ýüzüň bir tarapy sallanýar, bir gol gowşak ýa-da sözleýiş bozuk — derrew çagyryň.'],
    steps: [
      'Ýüz: ýylgyrmagyny haýyş ediň — bir tarapy sallanýarmy?',
      'Gol: iki golunu galdyrmagyny haýyş ediň — biri aşak düşýärmi?',
      'Söz: ýönekeý sözlem gaýtalasyn — sözleýiş bulaşykmy?',
      'Wagt: alamatlaryň haçan başlandygyny ýatda saklaň — bu bejergini kesgitleýär.',
      'Huşy ýerinde bolsa, kellesini sähelçe ýokary goýup ýatyryň.',
    ],
    dont: ['Iýmit, içgi ýa-da derman bermäň.', '«Geçer» diýip garaşmaň — her minut möhüm.'],
  },
  burns: {
    title: 'Ýanyk',
    callIf: ['Ýanyk uly, ýüzde, ellerde ýa-da jyns agzalarynda.', 'Elektrik ýa-da himiki ýanyk, ýa-da çagada.'],
    steps: [
      'Ýanygy 20 minut sowuk akýan suwuň aşagynda saklaň.',
      'Ýüzükleri we gysýan eşikleri çalt aýyryň (ýapyşan bolsa — galdyryň).',
      'Arassa mata ýa-da azyk plýonkasy bilen gowşak ýapyň.',
      'Adamy ýyly saklaň.',
    ],
    dont: ['Buz, ýag, diş pastasy ýa-da krem çalmaň.', 'Gabarçyklary ýarmaň.'],
  },
  seizure: {
    title: 'Titreme (sanjy)',
    callIf: ['Titreme 5 minutdan köp dowam edýär.', 'Ilkinji gezek, şikes bar, göwreli ýa-da oýanmaýar.'],
    steps: [
      'Töweregindäki gaty zatlary aýyryň, kellesiniň aşagyna ýumşak zat goýuň.',
      'Titremäniň başlan wagtyny belläň.',
      'Titreme gutaransoň — gapdala (dikeldiş ýagdaýyna) ýatyryň.',
      'Doly oýanýança ýanynda boluň.',
    ],
    dont: ['Agzyna hiç zat salmaň.', 'Adamy berk tutup saklamaň.'],
  },
  fainting: {
    title: 'Huşdan gitme',
    callIf: ['1 minutyň içinde oýanmaýar.', 'Döş agyrsy, güýçli kelle agyry ýa-da şikes bar.'],
    steps: [
      'Arkan ýatyryň we aýaklaryny 30 sm çemesi galdyryň.',
      'Dar eşiklerini gowşadyň, arassa howa beriň.',
      'Dem alyşyny barlaň: dem almasa — YÝR başlaň.',
      'Oýansa, birden turuzmaň — birnäçe minut otursyn.',
    ],
    dont: ['Ýüzüne suw sepmäň, urmaň.', 'Huşsuz adama içgi bermäň.'],
  },
  allergy: {
    title: 'Agyr allergiýa (anafilaksiýa)',
    callIf: ['Dem alyş kynlaşýar, dil ýa-da bokurdak çişýär.', 'Gowşaklyk, baş aýlanma, huşdan gitme.'],
    steps: [
      'Adamyň öz adrenalin awtoinýektory bar bolsa — budunyň daşky tarapyna ulanmaga kömek ediň.',
      'Dem almak kyn bolsa — oturdyň; gowşak bolsa — ýatyryp aýaklaryny galdyryň.',
      'Gowulaşmasa, 5 minutdan soň ikinji awtoinýektor ulanylyp bilner.',
      'Brigada gelýänçä ýanynda boluň.',
    ],
    dont: ['Adamy ýöretmäň ýa-da birden turuzmaň.', 'Gowulaşdy diýip çagyryşy ýatyrmaň.'],
  },
};

const ru: Record<GuideTopicId, Text> = {
  cpr: {
    title: 'Остановка сердца — СЛР',
    callIf: ['Человек не отвечает и не дышит нормально.'],
    steps: [
      'Убедитесь, что безопасно, потрясите за плечи и громко окликните.',
      'Если не отвечает и не дышит нормально — вызовите скорую, включите громкую связь.',
      'Положите руки в центр груди, руки прямые.',
      'Нажимайте 100–120 раз в минуту на глубину 5–6 см. После каждого нажатия дайте груди полностью подняться.',
      'Если принесли AED — включите его и выполняйте голосовые подсказки.',
      'Не останавливайтесь до приезда бригады или пока человек не очнётся.',
    ],
    dont: ['Не проверяйте дыхание дольше 10 секунд.', 'Не делайте долгих пауз между нажатиями.'],
    note: 'Необученным людям достаточно СЛР только руками.',
  },
  choking: {
    title: 'Удушье (инородное тело)',
    callIf: ['Человек не может говорить, кашлять или дышать.', 'Человек потерял сознание.'],
    steps: [
      'Спросите: «Вы подавились?» Если может кашлять — пусть продолжает кашлять.',
      'Если не может кашлять: наклоните вперёд и сделайте 5 сильных ударов основанием ладони между лопаток.',
      'Если не помогло: обхватите сзади, кулак над пупком, 5 резких толчков внутрь и вверх.',
      'Чередуйте 5 ударов и 5 толчков, пока предмет не выйдет.',
      'Если потерял сознание — вызовите скорую и начните СЛР.',
    ],
    dont: ['Не лезьте пальцами в рот вслепую.', 'Не давайте воду или еду.'],
    note: 'Ребёнку до 1 года: не давите на живот — 5 ударов по спине и 5 нажатий двумя пальцами на грудь.',
  },
  bleeding: {
    title: 'Сильное кровотечение',
    callIf: ['Кровь не останавливается или бьёт струёй.', 'Человек слабеет, бледнеет.'],
    steps: [
      'Сильно прижмите рану чистой тканью и не отпускайте.',
      'Если ткань пропиталась — не снимайте, положите сверху новую.',
      'По возможности поднимите раненую руку или ногу.',
      'Уложите человека и держите в тепле.',
    ],
    dont: ['Не вынимайте предметы из раны.', 'Не отпускайте давление, пока кровь не остановится.'],
    note: 'Жгут — только если вы обучены и давление не помогает: выше раны, запишите время.',
  },
  stroke: {
    title: 'Инсульт — тест FAST',
    callIf: ['Перекос лица, слабость в руке или нарушение речи — звоните сразу.'],
    steps: [
      'Лицо: попросите улыбнуться — одна сторона опущена?',
      'Рука: попросите поднять обе руки — одна опускается?',
      'Речь: попросите повторить простую фразу — речь нарушена?',
      'Время: запомните, когда начались симптомы — от этого зависит лечение.',
      'Если в сознании — уложите, слегка приподняв голову.',
    ],
    dont: ['Не давайте еду, питьё и лекарства.', 'Не ждите, что «пройдёт» — важна каждая минута.'],
  },
  burns: {
    title: 'Ожог',
    callIf: ['Ожог большой, на лице, руках или половых органах.', 'Электрический или химический ожог, или у ребёнка.'],
    steps: [
      'Охлаждайте ожог 20 минут под прохладной проточной водой.',
      'Быстро снимите кольца и тесную одежду (прилипшую — оставьте).',
      'Свободно накройте чистой тканью или пищевой плёнкой.',
      'Держите человека в тепле.',
    ],
    dont: ['Не наносите лёд, масло, зубную пасту или крем.', 'Не вскрывайте пузыри.'],
  },
  seizure: {
    title: 'Судороги',
    callIf: ['Судороги длятся дольше 5 минут.', 'Впервые, есть травма, беременность или не приходит в себя.'],
    steps: [
      'Уберите твёрдые предметы вокруг, подложите мягкое под голову.',
      'Засеките время начала судорог.',
      'После приступа — уложите на бок (восстановительное положение).',
      'Будьте рядом, пока человек полностью не придёт в себя.',
    ],
    dont: ['Ничего не кладите в рот.', 'Не удерживайте человека силой.'],
  },
  fainting: {
    title: 'Обморок',
    callIf: ['Не приходит в себя в течение 1 минуты.', 'Есть боль в груди, сильная головная боль или травма.'],
    steps: [
      'Уложите на спину и поднимите ноги примерно на 30 см.',
      'Ослабьте тесную одежду, дайте свежий воздух.',
      'Проверьте дыхание: если не дышит — начните СЛР.',
      'Когда очнётся, не поднимайте резко — пусть посидит несколько минут.',
    ],
    dont: ['Не брызгайте водой и не бейте по лицу.', 'Не давайте пить человеку без сознания.'],
  },
  allergy: {
    title: 'Тяжёлая аллергия (анафилаксия)',
    callIf: ['Затруднено дыхание, отекает язык или горло.', 'Слабость, головокружение, потеря сознания.'],
    steps: [
      'Если у человека есть свой автоинъектор адреналина — помогите ввести в наружную часть бедра.',
      'Если трудно дышать — усадите; если слабость — уложите и поднимите ноги.',
      'Если не лучше через 5 минут, можно ввести второй автоинъектор.',
      'Будьте рядом до приезда бригады.',
    ],
    dont: ['Не заставляйте ходить и не поднимайте резко.', 'Не отменяйте вызов, даже если стало лучше.'],
  },
};

const BY_LANG: Record<Lang, Record<GuideTopicId, Text>> = { tk, ru };

export function guideTopic(lang: Lang, id: GuideTopicId): GuideTopic {
  const icon = GUIDE_ORDER.find((g) => g.id === id)?.icon ?? 'plus';
  return { id, icon, ...BY_LANG[lang][id] };
}

export function isGuideTopic(id: string | undefined): id is GuideTopicId {
  return GUIDE_ORDER.some((g) => g.id === id);
}
