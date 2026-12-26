import { defineCollection } from 'astro:content';
import { z } from 'astro/zod';
import { docsLoader } from '@astrojs/starlight/loaders';
import { docsSchema } from '@astrojs/starlight/schema';

export const collections = {
  docs: defineCollection({
    loader: docsLoader(),
    schema: docsSchema({
      extend: z.object({
        // Repo paths (files or folders) whose behavior the page describes. scripts/check-docs.mjs
        // lists the pages whose sources changed since `verified`, so an agent re-checks them.
        sources: z.array(z.string()).default([]),
        // The commit the page was last checked against.
        verified: z.string().optional(),
      }),
    }),
  }),
};
