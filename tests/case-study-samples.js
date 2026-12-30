// One valid sample for each of the 13 case-study blocks. Media ids are replaced by real uploads in integration tests.
export const ID = 'fa4d35a7-9114-4ef3-a858-a260293d2c8f';
export const SAMPLES = {
  rich_text: { text: 'Plain paragraphs.' },
  statement: { text: 'Small tools, done well.' },
  image: { mediaId: ID, alt: 'A screen' },
  gallery: { items: [{ mediaId: ID, alt: 'First' }] },
  video: { url: 'https://example.com/clip' },
  before_after: { beforeMediaId: ID, afterMediaId: ID, beforeAlt: 'Old', afterAlt: 'New' },
  code: { language: 'js', code: '<script>alert(1)</script>' },
  metrics: { items: [{ label: 'Speed', value: '2x', source: 'Local benchmark' }] },
  timeline: { items: [{ label: 'Week 1', text: 'Prototype' }] },
  quote: { text: 'It works.' },
  callout: { text: 'Read this first.' },
  architecture_diagram: { nodes: [{ id: 'web', label: 'Web' }] },
  link_list: { items: [{ label: 'Docs', url: 'https://example.com/docs' }] },
};
export const INVALID = {
  video: [{ url: 'javascript:alert(1)' }, { url: 'https://user:pw@example.com/' }],
  link_list: [{ items: [{ label: 'x', url: 'data:text/html,hi' }] }, { items: [{ label: 'x', url: 'https://bank.example@evil.test/' }] }],
  architecture_diagram: [{ nodes: [{ id: 'a', label: 'A' }], edges: [{ from: 'a', to: 'z' }] }],
  callout: [{ tone: 'loud', text: 'x' }],
  metrics: [{ items: [{ label: 'Users', value: '1M' }] }],
  gallery: [{ items: [] }],
};
