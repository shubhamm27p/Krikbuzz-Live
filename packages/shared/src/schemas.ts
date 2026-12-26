import { z } from 'zod';

export const signupSchema = z.object({
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  name: z.string().trim().min(1, 'Name is required').max(60),
});

export const loginSchema = z.object({
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(1, 'Password is required'),
});

export const predictionSchema = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1).max(50),
  bucket: z.enum(['0-5', '6-10', '11+']),
});

export const chatSchema = z.object({
  text: z.string().trim().min(1, 'Message cannot be empty').max(400, 'Message too long'),
});

export const askSchema = z.object({
  question: z.string().trim().min(2, 'Please enter a question').max(250, 'Question too long'),
});

export const simulateSchema = z
  .object({
    count: z.number().int().min(1).max(30).optional(),
    runsOffBat: z.number().int().min(0).max(6).optional(),
    extras: z.number().int().min(0).max(5).optional(),
    extraType: z.enum(['none', 'wd', 'nb', 'b', 'lb']).optional(),
    isWicket: z.boolean().optional(),
    wicketType: z.enum(['bowled', 'caught', 'lbw', 'run out', 'stumped']).optional(),
    batter: z.string().trim().min(1).max(60).optional(),
    bowler: z.string().trim().min(1).max(60).optional(),
  })
  .optional();

export const pushSubscribeSchema = z.object({
  endpoint: z.string().url(),
  keys: z.object({
    p256dh: z.string().min(1),
    auth: z.string().min(1),
  }),
});
