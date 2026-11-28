# Avaliação vigente do Rambutan Slicer

**Versão avaliada** 0.7.9 (release publicada em 28 de novembro de 2026)  
**Data da avaliação** 28 de novembro de 2026  
**Nota geral** **8,3/10**

Este é o registro atual da avaliação. Nas próximas revisões, substitua o conteúdo deste arquivo pela análise da versão mais recente.

## Nota por critério

| Critério | Nota | Base da avaliação |
| --- | ---: | --- |
| Ferramentas de modelagem e preparação | 9,0 | Combina importação STEP, transformações, corte, cavidade, furos de drenagem, análise e posicionamento de suportes. A série 0.7.6–0.7.9 acrescenta os presets Sculpture Lattice e Fine Lattice e rafts perfuradas. Nos modelos de referência, os presets em treliça cobrem menos do que o preset padrão em três casos (ver Geração de suportes). |
| Fluxo e usabilidade | 8,2 | Organiza preparo, suportes, exportação e impressão por etapas, com busca de comandos e leitura de camadas. Os perfis automáticos têm nomes próprios e o painel de suportes rola dentro da área visível. |
| Confiabilidade da versão avaliada | 7,4 | TypeScript, testes unitários e de DOM, lint e verificação de textos traduzíveis passam depois da correção de testes desta revisão. A 0.7.9 foi publicada com 10 testes desatualizados, e o job "Auto-support metrics" do CI falha desde a 0.7.9. As novas treliças e o alívio da raft não têm testes geométricos próprios. |
| Documentação e distribuição | 8,4 | A release traz instaladores e versões portáteis para Windows x64 e x86, Flatpak e DMG universal, cada um com relatório de verificação de importação. Apenas o Windows x64 foi testado por uma pessoa. |

A média simples dos quatro critérios é 8,25, arredondada para **8,3/10**.

## Pontos fortes

- O fluxo abrange preparação geométrica, suportes automáticos e manuais, exportação para formatos de impressora e prévia das camadas.
- A 0.7.6 adicionou os presets **Sculpture Lattice** e **Fine Lattice** e dois padrões de raft perfurada. A 0.7.8 ajustou a raft do Sculpture Lattice (0,40 mm, furos de 12 lados, 2 mm de diâmetro, passo de 3 mm). A 0.7.9 tenta alturas alternativas quando os níveis padrão não permitem ligar duas hastes em diagonal.
- A 0.7.7 restringe a penetração do perfil no fatiamento 3DAA aos contatos que a definem ou aos esféricos. Isso evita alterar suportes existentes.
- A ponta esférica usa o mesmo raio, escalado por `sphereRadiusRatio`, na visualização, na exportação de geometria e no fatiamento.
- No preset padrão, a geração de suportes cobre de 99,6 % a 100 % das ilhas em cinco dos seis modelos de referência que têm ilhas, sem contatos descartados.
- STL, OBJ e 3MF usam o carregador nativo por caminho desde a 0.7.5, sem copiar o arquivo inteiro para o WebView.
- Os quatro relatórios oficiais da 0.7.9 (Windows x64, Windows x86, Linux Flatpak e macOS universal) confirmam a importação de 11 combinações de formato, incluindo STEP e STP. Eles também confirmam que um STEP inválido gera o relatório de diagnóstico. [Relatório oficial de verificação Windows x64 da 0.7.9](https://github.com/gilmardr/Rambutan-Slicer/releases/download/v0.7.9/VERIFICACAO-windows-x64.md)

## Limites observados

- A 0.7.9 foi publicada com 10 testes unitários falhando: 9 ainda esperavam os nomes antigos dos presets (Light, Medium, Heavy) e quatro presets embutidos, e 1 esperava o raio da ponta esférica sem o fator de escala. O código estava correto. Os testes foram corrigidos no commit `34ef3f7b`, e o job "Unit tests" do CI voltou a passar em `main`. A release 0.7.9 não foi regenerada.
- O job "Auto-support metrics" falha desde a 0.7.9, porque a linha de base das métricas de suporte não foi atualizada junto com a mudança no travamento (ver Geração de suportes).
- Na 0.7.9, os presets em treliça perdem cobertura ou robustez em três dos sete modelos de referência (corrigido após esta revisão), e escolher um deles troca a raft do usuário sem restaurá-la depois (corrigido após esta revisão). Os detalhes estão em Geração de suportes.
- Quatro releases (0.7.6 a 0.7.9) foram publicadas em cerca de duas horas, no mesmo dia. Esse ritmo deixou pouca margem para validação entre elas.
- A busca de alturas alternativas da 0.7.9, os presets em treliça e o alívio de material da raft não têm testes automatizados próprios de geometria. Os testes atuais conferem apenas a lista e os nomes dos presets.
- As travas relatadas na 0.7.3 (STL de 4.123.300 triângulos) e na 0.7.4 (OBJ antes do carregamento nativo) não foram reproduzidas novamente com os arquivos originais na interface instalada.
- O CHANGELOG da 0.7.6 anuncia instaladores EXE e MSI para Windows x64, mas a release 0.7.9 publica apenas instaladores EXE (NSIS) e versões portáteis.
- macOS e Linux só foram compilados e verificados de forma automatizada. Nenhuma pessoa testou essas versões, e o DMG sai sem assinatura nem notarização.
- Nesta revisão não houve teste manual da interface nem impressão física. A medição dos suportes usa modelos sintéticos e não modelos reais.

## Geração de suportes

Esta parte foi medida com `npm run bench:auto-supports`, que executa o mesmo caminho de posicionamento do worker do aplicativo (`runAutoPlaceRequest`) sobre os sete modelos sintéticos de `scripts/bench-auto-support-corpus.ts`. As ilhas desses modelos são fornecidas pelo próprio corpus, então a medição isola o posicionamento e não avalia a detecção. A densidade de contatos também segue a amostragem do corpus, por isso o número de candidatos é o mesmo nos três presets.

### Regressão do CI na 0.7.9

O job "Auto-support metrics" (`.github/workflows/test.yml`) falha nos commits `1338e500` (0.7.9) e `d2a0526a` (topo de `main` nesta revisão). A diferença em relação à linha de base aparece só em `sloped-cantilever`:

| Modo | Linha de base | 0.7.9 |
| --- | --- | --- |
| Padrão | 298 entidades, 128 travamentos, 1312,8 mm³ | 309 entidades, 139 travamentos, 1348,3 mm³ |
| Grade (`--grid`) | 32 travamentos | 33 travamentos |

Com o `autoBrace.ts` da 0.7.8, a comparação volta a ser idêntica. A causa é uma condição alterada na 0.7.9, que vale para todos os presets, não só para as treliças: o limite superior do apoio inferior passou a ser conferido na altura do próprio apoio (`atZ`), e não na altura do apoio superior (`atZ + dzGuess`). A condição nova está correta e libera ligações diagonais que antes eram recusadas sem motivo. Faltou atualizar `scripts/bench/auto-support-baseline.json` e `scripts/bench/auto-support-baseline-grid.json` no mesmo commit, como o próprio workflow pede. As duas linhas de base foram regeneradas depois desta revisão. Fora os tempos, só `sloped-cantilever` mudou, e as duas verificações voltaram a dar resultado idêntico.

### Presets em treliça comparados com o padrão

Configurações completas de cada preset (densidade, ângulo e perfil de tamanho), modo padrão. Cada célula traz a cobertura, o volume das hastes e, quando relevante, os órfãos ou os troncos.

| Modelo | Weave (padrão) | Sculpture Lattice | Fine Lattice |
| --- | --- | --- | --- |
| `overhang-slab` | 99,9 %, 5914 mm³, 0 órfãos | **97,1 %**, 5552 mm³, **10 órfãos** | 99,9 %, 5636 mm³, 2 órfãos |
| `narrow-rib` | 100 %, 338 mm³ | 100 %, 308 mm³ | **89,3 %**, 257 mm³ |
| `staggered-twins` | 100 %, 35 mm³ | 100 %, 35 mm³ | 100 %, 36 mm³ |
| `sloped-cantilever` | 99,6 %, 1348 mm³ | 99,5 %, 1455 mm³ | 99,5 %, 1523 mm³ |
| `steep-flat-wedge` | 41,1 %, 170 mm³, 9 troncos | **36,3 %, 15 mm³, 1 tronco** | **33,5 %, 16 mm³, 1 tronco** |
| `cavity-ceiling` | 100 %, 761 mm³ | 100 %, 761 mm³ | 100 %, 761 mm³ |

- **Face íngreme (`steep-flat-wedge`)**: com as treliças, o volume cai de 170 para cerca de 15 mm³. Restam 1 tronco até a plataforma, 10 galhos curtos e 2 tocos. Houve 15 falhas de construção de tronco e 10 recuos para apoio no próprio modelo, sem nenhum travamento. A estrutura resultante é muito mais frágil que a do preset padrão para a mesma face.
- **Laje em balanço (`overhang-slab`) com Sculpture Lattice**: 68 falhas de construção de tronco (zero no padrão) e 10 contatos descartados por cruzamento. A cobertura cai para 97,1 %.
- **Nervura estreita (`narrow-rib`) com Fine Lattice**: a cobertura cai para 89,3 %.
- Mesmo no preset padrão, `steep-flat-wedge` fica com 41 % de cobertura e a ilha marcada como não coberta. Isso já está na linha de base e não é novo.

**Corrigido depois desta revisão.** Todas as falhas de tronco eram `COLLISION_WITH_MODEL` (nenhuma rota até a plataforma), por duas causas em `sizeParameters` (`src/supports/autoSupport/parameterSizing.ts`):

1. As treliças forçavam um cone de 1 mm, contra 2,5 mm nos outros presets. Um cone tão curto ergue a borda do encaixe acima do próprio contato quando se inclina mais de 68–73°, e o roteador recusava todo tronco numa face íngreme.
2. O roteador validava o cone com o corpo da treliça (0,6–0,8 mm), mas `syncContactConeDiameters` depois alarga esse corpo até o diâmetro da haste. Com o cone mais longo, isso deixava 3 contatos do Fine Lattice com a borda até 0,058 mm acima do contato.

Agora as treliças usam o comprimento de cone do perfil e o corpo igual à haste, como os demais presets. Mantêm seu próprio contato, penetração e esfera. Resultado no mesmo corpus:

| Modelo | Sculpture Lattice antes → depois | Fine Lattice antes → depois |
| --- | --- | --- |
| `overhang-slab` | 97,1 %, 10 órfãos → 99,9 %, 0 órfãos | 99,9 %, 2 órfãos → 99,9 %, 0 órfãos |
| `narrow-rib` | 100 % → 100 % | 89,3 % → 100 % |
| `steep-flat-wedge` | 36,3 %, 15 mm³ → 41,1 %, 160 mm³ | 33,5 %, 16 mm³ → 37,5 %, 86 mm³ |

Em nenhum dos dois presets um cone sobe acima do próprio contato. Os presets sem treliça não mudaram, e as linhas de base do CI continuam idênticas. Os testes estão em `src/supports/__tests__/latticeTipSizing.test.ts`.

### Revisão de código

- **Raft que fica para trás**: `applyPresetSettings` (`src/supports/Settings/autoSupportPresets.ts`) aplica a raft da treliça (fundo sólido, sem parede, alívio ativado) quando um preset em treliça é escolhido. Ao voltar para Filigree, Weave, Buttress ou Hollow Core, a raft não é restaurada. Basta experimentar uma treliça uma vez para que a raft configurada pelo usuário seja trocada até ser ajustada à mão. Corrigido depois desta revisão: ao sair da treliça, os campos que ela alterou voltam ao valor anterior, exceto os editados à mão nesse meio-tempo (`src/supports/__tests__/latticeRaftRestore.test.ts`).
- **Alívio da raft** (`src/supports/Rafts/Crenelated/geometry/raftBaseRelief.ts`): a lógica está consistente. A erosão garante a parede mínima até a borda e os furos, a busca por células cobre todo o raio de exclusão dos pés de suporte, e o limite de 2500 aberturas aumenta o passo em vez de truncar a grade. Falta um teste automatizado.
- **Nova tentativa de travamento da 0.7.9**: só é feita em pares já escolhidos pela treliça esparsa, então não desfaz a redução de poluição da 0.7.2.

## Dependências

Da 0.7.2 para a 0.7.9, `package-lock.json` e `src-tauri/Cargo.lock` mudaram apenas no campo de versão do próprio aplicativo. As dependências de terceiros são as mesmas. A auditoria de dependências não foi repetida nesta revisão.

## Identificação da versão

A release publicada é a **0.7.9**, tag `v0.7.9`, commit `1338e500bbc0664e0fd497b7a90632b78deb3f39`. `package.json`, `package-lock.json`, Cargo e a configuração do Tauri estão sincronizados para 0.7.9. Os testes foram validados no commit seguinte, `34ef3f7b`, que só altera arquivos de teste. [Release oficial Rambutan Slicer v0.7.9](https://github.com/gilmardr/Rambutan-Slicer/releases/tag/v0.7.9)

### Verificação desta revisão

Executado em `d2a0526a`, Windows, Node 22:

| Verificação | Resultado |
| --- | --- |
| `npx tsc --noEmit` | sem erros |
| `node scripts/run-node-tests.mjs unit` | todos os lotes passam, 0 falhas |
| `node scripts/run-node-tests.mjs dom` | 52 aprovados, 0 falhas |
| `npm run check:lint` | sem avisos |
| `npm run check:i18n-literals` | sem pendências |
| `npm run bench:auto-supports -- --check` | falhava (`sloped-cantilever`, 11 travamentos a mais); idêntico depois de regenerar a linha de base |
| `npm run bench:auto-supports -- --grid --baseline scripts/bench/auto-support-baseline-grid.json --check` | falhava (`sloped-cantilever`, 1 travamento a mais); idêntico depois de regenerar a linha de base |

Esta revisão não gerou os executáveis nem os instaladores. Os artefatos avaliados são os da release no GitHub.

### Artefatos publicados

| Plataforma | Arquivo | SHA-256 |
| --- | --- | --- |
| Windows x64, instalador | `Rambutan.Slicer_0.7.9_x64-setup.exe` | `d65ec8ccd71c1eaa28687805ea7d552d99833d3127f94f131e9349eda49fc071` |
| Windows x64, executável | `Rambutan-Slicer_0.7.9_x64.exe` | `474a31e68860ac916306d0678d129e5b8e426c6427dac1994cd1caee7ed5df9a` |
| Windows x64, portátil | `Rambutan-Slicer_0.7.9_x64_portable.zip` | `b1ef7d82267a3812396071a0345008a02c8afd584b857b1fa8b5b627578dc718` |
| Windows x86, instalador | `Rambutan.Slicer_0.7.9_x86-setup.exe` | `141494402084a78893c0642f639abde0d25476d3dd99f9defca0fda122e49e1e` |
| Windows x86, executável | `Rambutan-Slicer_0.7.9_x86.exe` | `530a557bcb7d8c70d87a8b4e9582255e2d0fdf28256ff0d0b0b42b962d976c94` |
| Windows x86, portátil | `Rambutan-Slicer_0.7.9_x86_portable.zip` | `caa098188a92177b5b6efdbba7a3e3bc410df65b6c0394f22af7bdbaf3acb91e` |
| Linux x64, Flatpak | `rambutan-slicer-0.7.9-x86_64.flatpak` | `b893280bc4ba32c3a3395ed2973a8271206aef658842828488e5273a605c9cd2` |
| macOS universal, DMG | `Rambutan.Slicer_0.7.9_universal.dmg` | `cc82cf83c90b4ea453fdbedc8466eefd040d15633dae120d43e68c2dccab9c08` |
| macOS, app compactado | `Rambutan.Slicer.app.tar.gz` | `40d2f6229547468931e6ab691163e8da5ecf5a219d1fb7eae180e4b14a0c7850` |

Os hashes são os informados pelo GitHub para cada arquivo da release.

## Avaliação final

O Rambutan Slicer 0.7.9 recebe **8,3/10**. As ferramentas de suporte avançaram: há dois presets em treliça, rafts perfuradas e correções no fatiamento 3DAA e nas ligações diagonais. A distribuição cobre quatro plataformas com verificação automatizada de importação. A geração de suportes padrão continua sólida nos modelos de referência. Os presets em treliça ainda ficam abaixo dela em faces íngremes, lajes grandes e nervuras estreitas, e trocam a raft do usuário sem restaurá-la. O CI de métricas de suporte está vermelho desde a 0.7.9 por falta de atualização da linha de base. Também falta reabrir na interface instalada os arquivos que travaram nas versões 0.7.3 e 0.7.4 e fazer a validação física de impressão.
