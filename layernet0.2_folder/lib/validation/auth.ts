import { z } from "zod";

const email = z
  .string({ error: "Email is required." })
  .trim()
  .toLowerCase()
  .min(1, "Email is required.")
  .max(254, "Email must be at most 254 characters.")
  .pipe(z.email({ error: "Enter a valid email address." }));

export const SignUpSchema = z
  .object({
    displayName: z
      .string({ error: "Name is required." })
      .trim()
      .min(1, "Name is required.")
      .max(80, "Name must be at most 80 characters."),
    email,
    password: z
      .string({ error: "Password is required." })
      .min(10, "Password must be at least 10 characters.")
      .max(128, "Password must be at most 128 characters.")
      .refine((value) => /[A-Za-z]/.test(value) && /[0-9]/.test(value), "Password must contain at least one letter and one number."),
  })
  .strict();

export const SignInSchema = z
  .object({
    email,
    password: z.string({ error: "Password is required." }).min(1, "Password is required.").max(128, "Password is too long."),
  })
  .strict();
