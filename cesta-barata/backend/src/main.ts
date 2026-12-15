import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableCors({ origin: process.env.FRONTEND_URL ?? 'http://localhost:4200' });
  app.enableShutdownHooks(); // para o bot do Telegram parar direito
  await app.listen(Number(process.env.PORT ?? 3000));
}
bootstrap();
