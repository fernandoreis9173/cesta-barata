import { Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Job, Queue } from 'bullmq';
import { ColetaInstagramService } from './coleta-instagram.service';
import { InstagramApiService } from './instagram-api.service';

export const FILA_INSTAGRAM = 'instagram';
export const AGENDA_NOTURNA = 'coleta-noturna';

/** Horário da coleta (cron) e fuso. Padrão: todo dia às 22h. */
export const horarioColeta = () => ({
  pattern: process.env.INSTAGRAM_HORARIO?.trim() || '0 22 * * *',
  tz: process.env.INSTAGRAM_FUSO?.trim() || 'America/Sao_Paulo',
});

/**
 * Roda a coleta na fila do Redis: o agendamento sobrevive a reinícios do backend
 * e nunca roda duas coletas ao mesmo tempo (concurrency 1).
 */
@Processor(FILA_INSTAGRAM, { concurrency: 1 })
export class ColetaInstagramProcessor extends WorkerHost implements OnApplicationBootstrap {
  private readonly log = new Logger(ColetaInstagramProcessor.name);

  constructor(
    private readonly coleta: ColetaInstagramService,
    private readonly api: InstagramApiService,
    @InjectQueue(FILA_INSTAGRAM) private readonly fila: Queue,
  ) {
    super();
  }

  async onApplicationBootstrap() {
    if (!this.api.configurado) {
      await this.fila.removeJobScheduler(AGENDA_NOTURNA);
      this.log.log('Coleta do Instagram desligada (INSTAGRAM_TOKEN / INSTAGRAM_USER_ID vazios).');
      return;
    }
    const horario = horarioColeta();
    await this.fila.upsertJobScheduler(AGENDA_NOTURNA, horario, { name: 'coletar', data: {} });
    this.log.log(`Coleta do Instagram agendada: "${horario.pattern}" (${horario.tz}).`);
  }

  async process(job: Job<{ supermercadoId?: string }>) {
    if (job.data.supermercadoId) return [await this.coleta.coletar(job.data.supermercadoId)];
    return this.coleta.coletarTodos();
  }
}
