import { z } from "zod";

const durationHint = "Введите целое число от 1 до 540.";

export const meetingTypeSchema = z.object({
  id: z
    .string()
    .regex(
      /^[a-z0-9]+(-[a-z0-9]+)*$/,
      "Используйте строчные латинские буквы и цифры. Части можно разделять дефисом.",
    )
    .max(64, "Используйте до 64 символов."),
  name: z.string().trim().min(1, "Введите название."),
  description: z
    .string()
    .overwrite((value) =>
      value.replace(/^[\p{White_Space}\uFEFF]+|[\p{White_Space}\uFEFF]+$/gu, ""),
    )
    .min(1, "Введите описание."),
  durationMinutes: z.int(durationHint).min(1, durationHint).max(540, durationHint),
});
