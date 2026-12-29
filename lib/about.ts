import { contentDir, list, readMdxFile, strings, text } from './content.ts';

/**
 * About-page content from `content/about.mdx`, bind-mount editable. `icon` is a
 * stable key, so this stays presentation-free; AboutClient maps it to JSX.
 */
export const SKILL_ICON_NAMES = ['ops', 'network', 'data', 'business'] as const;
export type SkillIcon = (typeof SKILL_ICON_NAMES)[number];

export interface SkillGroup {
  name: string;
  icon: SkillIcon;
  items: string[];
}

export const INTEREST_ICON_NAMES = [
  'server',
  'bot',
  'gamepad',
  'camera',
  'wrench',
  'sprout',
] as const;
export type InterestIcon = (typeof INTEREST_ICON_NAMES)[number];

export interface Interest {
  name: string;
  icon: InterestIcon;
  blurb: string;
}

export interface About {
  heading: string;
  skills: SkillGroup[];
  interests: Interest[];
  skillsHeading: string;
  skillsBlurb: string;
  interestsHeading: string;
  interestsBlurb: string;
  /** Falls back to the caller's name-derived line. */
  description: string;
  /** MDX body: the bio paragraphs. */
  content: string;
}

/** Object entries of a frontmatter list that have a non-empty `name`. */
function named(
  value: unknown,
): Array<Record<string, unknown> & { name: string }> {
  return list<unknown>(value).flatMap((entry) => {
    if (typeof entry !== 'object' || entry === null) return [];
    const item = entry as Record<string, unknown>;
    const name = text(item.name, '');
    return name ? [{ ...item, name }] : [];
  });
}

/** Returns default content if `content/about.mdx` is missing or unparseable. */
export function getAbout(fallbackDescription: string): About {
  const file = readMdxFile(contentDir(), 'about');
  const data = file?.data ?? {};
  return {
    heading: text(data.heading, 'About Me'),
    skills: named(data.skills).map((group) => ({
      name: group.name,
      icon: group.icon as SkillIcon,
      items: strings(group.items),
    })),
    interests: named(data.interests).map((interest) => ({
      name: interest.name,
      icon: interest.icon as InterestIcon,
      blurb: text(interest.blurb, ''),
    })),
    skillsHeading: text(data.skillsHeading, 'Skills'),
    skillsBlurb: text(data.skillsBlurb, 'The tools I use most.'),
    interestsHeading: text(data.interestsHeading, 'Interests'),
    interestsBlurb: text(data.interestsBlurb, 'What I do outside work.'),
    description: text(data.description, fallbackDescription),
    content: file?.content ?? '',
  };
}
