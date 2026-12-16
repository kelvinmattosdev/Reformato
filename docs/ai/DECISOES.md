# Compressão local
- Usar Sharp e FFmpeg existentes. Preservar o fluxo Converter e oferecer Comprimir como alternativa. Nada de upload.
- Limite SI individual inclusivo, calculado com inteiros. Percentual representa redução, não qualidade do encoder. Não completar com bytes artificiais. Se já couber no tamanho pedido, não duplicar.
- Após avaliação da prévia, substituir WebP/MP4 fixos por seletor de extensão por arquivo, mantendo a original se compatível. Nível prioriza velocidade; tamanho e percentual refinam a meta. Não sobrescrever. Validar o tamanho temporário antes de publicar.
- Pacotes Windows/Linux/macOS e commit/push somente após aprovação da prévia. macOS ainda exige motor verificado por arquitetura, configuração de distribuição e validação em Mac.
