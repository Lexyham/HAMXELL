export function buildJsonFeed({ title, origin, path, feedPath, items }) {
  return {
    version: 'https://jsonfeed.org/version/1.1',
    title,
    home_page_url: origin + path,
    feed_url: origin + feedPath,
    items: items.map((i) => ({
      id: i.guid ?? origin + i.link,
      url: origin + i.link,
      title: i.title,
      content_text: i.text ?? '',
      date_published: new Date(i.date).toISOString(),
    })),
  };
}
