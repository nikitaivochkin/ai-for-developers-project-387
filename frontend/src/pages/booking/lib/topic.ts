const edgeWhitespace = /^[\p{White_Space}\uFEFF]+|[\p{White_Space}\uFEFF]+$/gu;
const lineBreak = /[\n\r\v\f]/;
const allLineBreaks = /[\n\r\v\f]/g;
const innerLineSeparators = /[\u0085\u2028\u2029]/;

export const meetingTopicMessages = {
  blank: "Введите тему встречи.",
  multiline: "Тема должна быть одной строкой без переносов.",
  tooLong: "Тема должна содержать не более 200 символов.",
} as const;

export type MeetingTopicError = keyof typeof meetingTopicMessages;

export function hasLineBreak(value: string) {
  return lineBreak.test(value);
}

export function stripLineBreaks(value: string) {
  return value.replace(allLineBreaks, "");
}

export function trimMeetingTopic(value: string) {
  return value.replace(edgeWhitespace, "");
}

export function meetingTopicLength(value: string) {
  return Array.from(value).length;
}

export function meetingTopicError(value: string): MeetingTopicError | null {
  if (hasLineBreak(value)) return "multiline";
  const trimmed = trimMeetingTopic(value);
  if (innerLineSeparators.test(trimmed)) return "multiline";
  if (!trimmed) return "blank";
  if (meetingTopicLength(trimmed) > 200) return "tooLong";
  return null;
}
