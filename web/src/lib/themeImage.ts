export function themeImage(theme: string, category = '') {
  return /咖啡|coffee|餐|food|drink/i.test(theme) || category === 'food'
    ? '/images/scene-cafe.jpg'
    : '/images/scene-city.jpg'
}
