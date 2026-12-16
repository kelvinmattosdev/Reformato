# Prévia de compressão · base fbfd754
Worktree compartilhado. Sem commit, push ou versões distribuíveis antes de aprovação.
- Front-end: src/ e scripts/smoke-compression-ui.cjs; alternar Converter/Comprimir, entrada e resultado por arquivo, preservar conversão normal. Aceite em Electron.
- Back-end: electron/compress-video.cjs e test/compress-video.test.cjs; MP4 íntegro com áudio quando presente, tamanho medido, testes com FFmpeg.
- Coordenador: demais arquivos, IPC, Sharp, limites, integração e prévia; QA revisão independente.

Job de compressão: {id, target, compression}, target escolhido em ImportedFile.compressionFormats: string[]; compressionTarget é a extensão inicial compatível (ausente para áudio). compression = {mode:'level',value:'low'|'medium'|'high'|'extreme'} (reduções 15/35/55/75%) ou {mode:'percent',value:string} (redução >0 e <100) ou {mode:'size',value:string,unit:'KB'|'MB'|'GB'}. Decimal com vírgula ou ponto até 6 casas, SI. Progress.outputSize?: number em bytes. Mesmo preload. Limite máximo por item, nunca aumentar, erro se impossível. Imagens podem perder resolução; vídeo pode reduzir resolução e qualidade.

compressVideo({input,source,temporary,limit,executable,onProgress,target,fast}) retorna Promise<caminho absoluto do vídeo temporário no contêiner escolhido dentro de temporary>. Coordenador exporta runFfmpeg de conversion.cjs e verifica stat antes da gravação exclusiva. Erro impossível code='LIMIT_UNREACHABLE'.
