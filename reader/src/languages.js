// ISO 639-1: the two-letter language codes (184). A language tag of OQF starts with one of them, or with a three-letter code of
// ISO 639-2/3 when the language has no two-letter code (Part 1, section 2.7).
//
// Source and date: the ISO 639-1 registry as published by the Library of Congress (ISO 639 Registration Authority), state of
// 2026; cross-checked on 2026-12-04 against Node's built-in ICU (Intl.DisplayNames, type `language`, every candidate aa..zz that
// resolves to a name different from itself) from which the six codes withdrawn from the registry (in, iw, ji, jw, mo, sh) were removed.

export const LANGUAGES_639_1 = new Set(
  `aa ab ae af ak am an ar as av ay az ba be bg bh bi bm bn bo br bs ca ce ch co cr cs cu cv cy da de dv dz ee el en eo es et eu
fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks
ku kv kw ky la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om or os pa pi pl ps pt qu
rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ta te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa
wo xh yi yo za zh zu`.split(/\s+/),
);
