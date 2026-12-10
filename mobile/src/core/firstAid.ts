import type { Category } from './types';

// Generic, safe first-aid guidance shown while help is on the way.
// Must be reviewed by the team's medical adviser before the demo.
type Lines = { do: string[]; dont: string[] };
type Lang = 'tk' | 'ru';
type Key = Category | 'arrest';

const tk: Record<Key, Lines> = {
  arrest: {
    do: ['Derrew YÝR-e başlaň: döşüň ortasyna minutda 100–120 gezek basyň.', 'Ýakynda AED bar bolsa, kimdir birini getirmäge iberiň.', 'Brigada gelýänçä durmaň.'],
    dont: ['Dem alýarmy diýip 10 sekuntdan köp barlamaň.', 'Adamy ýeke goýmaň.'],
  },
  heart: {
    do: ['Adamy oturdyň ýa-da ýarym oturdyp ýatyryň.', 'Dar eşiklerini gowşadyň, arassa howa beriň.', 'Huşuny ýitirip, dem almasa — YÝR başlaň.'],
    dont: ['Ýöretmäň we ýeke goýmaň.', 'Lukman bellemedik derman bermäň.', 'Iýmit ýa-da içgi bermäň.'],
  },
  trauma: {
    do: ['Arassa mata bilen ýaranyň üstüne berk basyň we goýbermäň.', 'Mata gana batsa, üstünden täzesini goýuň.', 'Adamy ýyly saklaň.'],
    dont: ['Ýara giren zady çykarmaň.', 'Oňurga şikesi bolup biljek bolsa, adamy gozgamaň.'],
  },
  breathing: {
    do: ['Adamy oturdyň, sähelçe öňe egilsin.', 'Öz ingalýatory bar bolsa, ulanmaga kömek ediň.', 'Penjiräni açyň, arassa howa beriň.'],
    dont: ['Arkan ýatyrmaň.', 'Ýeke goýmaň.'],
  },
  child: {
    do: ['Çagany ýanyňyzda saklaň we ýagdaýyny synlaň.', 'Titreme bolsa: gapdala ýatyryň, kellesini goraň.', 'Titremäniň wagtyny belläň.'],
    dont: ['Titreme wagtynda agzyna hiç zat salmaň.', 'Çagany berk tutup saklamaň.', 'Lukman bellemedik derman bermäň.'],
  },
  obstetric: {
    do: ['Aýaly çep gapdalyna ýatyryň.', 'Ýyly saklaň we arkaýynlaşdyryň.', 'Sanjylaryň wagtyny belläň.'],
    dont: ['Çagany çekmäň.', 'Ýeke goýmaň.'],
  },
  other: {
    do: ['Adamyň ýanynda boluň.', 'Huşsuz, ýöne dem alýan bolsa — gapdala (dikeldiş ýagdaýyna) ýatyryň.'],
    dont: ['Iýmit ýa-da içgi bermäň.', 'Gerek bolmasa gozgamaň.'],
  },
};

const ru: Record<Key, Lines> = {
  arrest: {
    do: ['Сразу начните СЛР: нажимайте в центр груди 100–120 раз в минуту.', 'Если рядом есть AED — пошлите кого-нибудь за ним.', 'Не останавливайтесь до приезда бригады.'],
    dont: ['Не проверяйте дыхание дольше 10 секунд.', 'Не оставляйте человека одного.'],
  },
  heart: {
    do: ['Усадите или уложите человека полусидя.', 'Ослабьте тесную одежду, обеспечьте свежий воздух.', 'Если потерял сознание и не дышит — начните СЛР.'],
    dont: ['Не давайте ходить и не оставляйте одного.', 'Не давайте лекарства, которые не назначал врач.', 'Не давайте есть и пить.'],
  },
  trauma: {
    do: ['Сильно прижмите рану чистой тканью и не отпускайте.', 'Если ткань пропиталась — положите сверху новую.', 'Держите человека в тепле.'],
    dont: ['Не вынимайте предметы из раны.', 'Не двигайте человека, если возможна травма позвоночника.'],
  },
  breathing: {
    do: ['Усадите человека, слегка наклонив вперёд.', 'Если есть свой ингалятор — помогите им воспользоваться.', 'Откройте окно, дайте свежий воздух.'],
    dont: ['Не укладывайте на спину.', 'Не оставляйте одного.'],
  },
  child: {
    do: ['Держите ребёнка рядом и наблюдайте.', 'При судорогах: положите на бок, защитите голову.', 'Засеките время судорог.'],
    dont: ['Не кладите ничего в рот во время судорог.', 'Не удерживайте ребёнка силой.', 'Не давайте лекарства без назначения врача.'],
  },
  obstetric: {
    do: ['Уложите женщину на левый бок.', 'Держите в тепле, успокойте.', 'Засекайте время схваток.'],
    dont: ['Не тяните ребёнка.', 'Не оставляйте одну.'],
  },
  other: {
    do: ['Оставайтесь рядом с человеком.', 'Если без сознания, но дышит — положите на бок (восстановительное положение).'],
    dont: ['Не давайте есть и пить.', 'Не двигайте без необходимости.'],
  },
};

export function firstAid(lang: Lang, category: Category, suspectedArrest: boolean): Lines {
  const table = lang === 'ru' ? ru : tk;
  return suspectedArrest ? table.arrest : table[category];
}
