const colors = ['#dbc6ff', '#aad5ff', '#ffd4a8', '#a7e5d3', '#f6b8d6', '#e6e4ff'];

export function renderStarfield(container, columns, rows, seed) {
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const stars = document.createDocumentFragment();

  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const star = document.createElement('span');
      const sparkle = random() > .78;
      star.className = sparkle ? 'starfield-star starfield-sparkle' : 'starfield-star';
      star.style.left = `${(column + .12 + random() * .76) / columns * 100}%`;
      star.style.top = `${(row + .12 + random() * .76) / rows * 100}%`;
      star.style.color = colors[Math.floor(random() * colors.length)];
      star.style.setProperty('--star-size', `${(sparkle ? 9 + random() * 5 : 1.25 + random() * 1.4).toFixed(2)}px`);
      star.style.setProperty('--star-opacity', (sparkle ? .86 + random() * .14 : .42 + random() * .38).toFixed(2));
      star.style.setProperty('--star-duration', `${(sparkle ? 3.4 + random() * 2.6 : 4.8 + random() * 4.2).toFixed(2)}s`);
      star.style.setProperty('--star-delay', `-${(random() * 9).toFixed(2)}s`);
      stars.append(star);
    }
  }

  container.replaceChildren(stars);
}
