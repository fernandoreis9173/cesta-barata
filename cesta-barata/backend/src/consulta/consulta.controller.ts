import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { BaseComparacao, ConsultaService, FiltroValidade } from './consulta.service';

const VALIDADES: FiltroValidade[] = ['todas', 'vigentes', 'vencidas', 'sem_validade'];

@Controller('api')
export class ConsultaController {
  constructor(private readonly consulta: ConsultaService) {}

  @Get('dashboard')
  dashboard() {
    return this.consulta.dashboard();
  }

  /** GET /api/ofertas?supermercadoId=todos&busca=calabresa&ano=2026&mes=11&dia=20&validade=vigentes */
  @Get('ofertas')
  listar(
    @Query('supermercadoId') supermercadoId?: string,
    @Query('busca') busca?: string,
    @Query('ano') ano?: string,
    @Query('mes') mes?: string,
    @Query('dia') dia?: string,
    @Query('validade') validade?: string,
  ) {
    return this.consulta.listarOfertas({
      supermercadoId: supermercadoId || 'todos',
      busca,
      ano: numero(ano, 2000, 2100),
      mes: numero(mes, 1, 12),
      dia: numero(dia, 1, 31),
      validade: VALIDADES.includes(validade as FiltroValidade) ? (validade as FiltroValidade) : 'todas',
    });
  }

  /** GET /api/comparar?produtos=calabresa,salsicha,picanha&base=unidade&vigentes=true */
  @Get('comparar')
  comparar(@Query('produtos') produtos?: string, @Query('base') base?: string, @Query('vigentes') vigentes?: string) {
    const termos = (produtos ?? '').split(',').map((p) => p.trim()).filter(Boolean);
    if (!termos.length) throw new BadRequestException('Informe ao menos um produto.');
    const baseOk: BaseComparacao = base === 'embalagem' ? 'embalagem' : 'unidade';
    return this.consulta.comparar(termos, baseOk, vigentes === 'true');
  }
}

function numero(valor: string | undefined, min: number, max: number): number | undefined {
  const n = Number(valor);
  return Number.isInteger(n) && n >= min && n <= max ? n : undefined;
}
