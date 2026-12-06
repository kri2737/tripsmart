const { z } = require('zod');

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(8000),
  MONGO_URI: z.string().min(1, 'MONGO_URI is required'),
  JWT_SECRET: z.string().min(8, 'JWT_SECRET must be at least 8 characters'),
  GROQ_API_KEY: z.string().min(1, 'GROQ_API_KEY is required'),
  GOOGLE_API_KEY: z.string().optional().default(''),
  UNSPLASH_ACCESS_KEY: z.string().optional().default('')
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('INVALID ENVIRONMENT CONFIGURATION:');
  parsed.error.issues.forEach((issue) => {
    console.error(` - ${issue.path.join('.')}: ${issue.message}`);
  });
  process.exit(1);
}

module.exports = parsed.data;
