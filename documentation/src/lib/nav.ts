// The site's top-level sections: the header's tabs and the mobile menu's links.
import { url } from './data';

export const SECTIONS = [
  { label: 'Learn', href: url('/learn/start/introduction/'), match: '/learn/' },
  { label: 'API', href: url('/api/'), match: '/api/' },
  { label: 'Examples', href: url('/examples/'), match: '/examples/' },
  { label: 'Backends', href: url('/backends/'), match: '/backends/' },
  { label: 'Showcase', href: url('/showcase/'), match: '/showcase/' },
  { label: 'Changelog', href: url('/changelog/'), match: '/changelog/' },
];

export const activeSection = (pathname: string) => SECTIONS.find(s => pathname.startsWith(url(s.match)))?.label;
