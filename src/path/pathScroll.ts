// От центра текущего урока до конца последнего ряда — below px. Снизу нужно
// место для струек дыма (220 px + 8 px покачивания, край за 150 px до конца
// последнего ряда). Запас заканчивается за видимой областью и едет при «резинке».
const FOG_BLEED = 84

/** У нижнего предела центр урока должен быть на 40 % видимой высоты.
 * Увеличиваем окно прокрутки вместе со списком, чтобы нижние ряды и дым
 * не добавляли ни пикселя свободного хода. На большом экране дополняем дым. */
export function pathScrollSize(visible: number, below: number) {
  const center = Math.round(visible * 0.4)
  const tail = Math.max(FOG_BLEED, visible - center - below)
  return { height: center + below + tail, tail }
}
