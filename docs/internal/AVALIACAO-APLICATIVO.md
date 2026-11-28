# Avaliação vigente do Rambutan Slicer

**Versão avaliada** 0.7.9 (release publicada em 28 de novembro de 2026)  
**Data da avaliação** 28 de novembro de 2026  
**Nota geral** **8,4/10**

Este é o registro atual da avaliação. Nas próximas revisões, substitua o conteúdo deste arquivo pela análise da versão mais recente.

## Nota por critério

| Critério | Nota | Base da avaliação |
| --- | ---: | --- |
| Ferramentas de modelagem e preparação | 9,2 | Combina importação STEP, transformações, corte, cavidade, furos de drenagem, análise e posicionamento de suportes. A série 0.7.6–0.7.9 acrescenta os presets Sculpture Lattice e Fine Lattice e rafts perfuradas configuráveis. |
| Fluxo e usabilidade | 8,2 | Organiza preparo, suportes, exportação e impressão por etapas, com busca de comandos e leitura de camadas. Os perfis automáticos têm nomes próprios e o painel de suportes rola dentro da área visível. |
| Confiabilidade da versão avaliada | 7,6 | TypeScript, testes unitários e de DOM, lint e verificação de textos traduzíveis passam depois da correção de testes desta revisão. A 0.7.9 foi publicada com 10 testes desatualizados. As novas treliças e o alívio da raft não têm testes geométricos próprios. |
| Documentação e distribuição | 8,4 | A release traz instaladores e versões portáteis para Windows x64 e x86, Flatpak e DMG universal, cada um com relatório de verificação de importação. Apenas o Windows x64 foi testado por uma pessoa. |

A média simples dos quatro critérios é 8,35, arredondada para **8,4/10**.

## Pontos fortes

- O fluxo abrange preparação geométrica, suportes automáticos e manuais, exportação para formatos de impressora e prévia das camadas.
- A 0.7.6 adicionou os presets **Sculpture Lattice** e **Fine Lattice** e dois padrões de raft perfurada. A 0.7.8 ajustou a raft do Sculpture Lattice (0,40 mm, furos de 12 lados, 2 mm de diâmetro, passo de 3 mm). A 0.7.9 tenta alturas alternativas quando os níveis padrão não permitem ligar duas hastes em diagonal.
- A 0.7.7 restringe a penetração do perfil no fatiamento 3DAA aos contatos que a definem ou aos esféricos. Isso evita alterar suportes existentes.
- A ponta esférica usa o mesmo raio, escalado por `sphereRadiusRatio`, na visualização, na exportação de geometria e no fatiamento.
- STL, OBJ e 3MF usam o carregador nativo por caminho desde a 0.7.5, sem copiar o arquivo inteiro para o WebView.
- Os quatro relatórios oficiais da 0.7.9 (Windows x64, Windows x86, Linux Flatpak e macOS universal) confirmam a importação de 11 combinações de formato, incluindo STEP e STP. Eles também confirmam que um STEP inválido gera o relatório de diagnóstico. [Relatório oficial de verificação Windows x64 da 0.7.9](https://github.com/gilmardr/Rambutan-Slicer/releases/download/v0.7.9/VERIFICACAO-windows-x64.md)

## Limites observados

- A 0.7.9 foi publicada com 10 testes unitários falhando: 9 ainda esperavam os nomes antigos dos presets (Light, Medium, Heavy) e quatro presets embutidos, e 1 esperava o raio da ponta esférica sem o fator de escala. O código estava correto. Os testes foram corrigidos no commit `34ef3f7b`, que passou a ser o topo de `main` e `main-rambutan`. A release 0.7.9 não foi regenerada.
- Quatro releases (0.7.6 a 0.7.9) foram publicadas em cerca de duas horas, no mesmo dia. Esse ritmo deixou pouca margem para validação entre elas.
- A busca de alturas alternativas da 0.7.9, os presets em treliça e o alívio de material da raft não têm testes automatizados próprios de geometria. Os testes atuais conferem apenas a lista e os nomes dos presets.
- As travas relatadas na 0.7.3 (STL de 4.123.300 triângulos) e na 0.7.4 (OBJ antes do carregamento nativo) não foram reproduzidas novamente com os arquivos originais na interface instalada.
- O CHANGELOG da 0.7.6 anuncia instaladores EXE e MSI para Windows x64, mas a release 0.7.9 publica apenas instaladores EXE (NSIS) e versões portáteis.
- macOS e Linux só foram compilados e verificados de forma automatizada. Nenhuma pessoa testou essas versões, e o DMG sai sem assinatura nem notarização.
- Nesta revisão não houve teste manual da interface nem impressão física.

## Dependências

Da 0.7.2 para a 0.7.9, `package-lock.json` e `src-tauri/Cargo.lock` mudaram apenas no campo de versão do próprio aplicativo. As dependências de terceiros são as mesmas. A auditoria de dependências não foi repetida nesta revisão.

## Identificação da versão

A release publicada é a **0.7.9**, tag `v0.7.9`, commit `1338e500bbc0664e0fd497b7a90632b78deb3f39`. `package.json`, `package-lock.json`, Cargo e a configuração do Tauri estão sincronizados para 0.7.9. Os testes foram validados no commit seguinte, `34ef3f7b`, que só altera arquivos de teste. [Release oficial Rambutan Slicer v0.7.9](https://github.com/gilmardr/Rambutan-Slicer/releases/tag/v0.7.9)

### Verificação desta revisão

Executado em `34ef3f7b`, Windows, Node 22:

| Verificação | Resultado |
| --- | --- |
| `npx tsc --noEmit` | sem erros |
| `node scripts/run-node-tests.mjs unit` | todos os lotes passam, 0 falhas |
| `node scripts/run-node-tests.mjs dom` | 52 aprovados, 0 falhas |
| `npm run check:lint` | sem avisos |
| `npm run check:i18n-literals` | sem pendências |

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

O Rambutan Slicer 0.7.9 recebe **8,4/10**, a mesma nota da 0.7.5 candidata. As ferramentas de suporte avançaram: há dois presets em treliça, rafts perfuradas e correções no fatiamento 3DAA e nas ligações diagonais. A distribuição agora cobre quatro plataformas com verificação automatizada de importação. Esses ganhos são compensados por testes desatualizados na release, pela ausência de testes geométricos para as novas treliças e por releases muito próximas umas das outras. Também falta reabrir na interface instalada os arquivos que travaram nas versões 0.7.3 e 0.7.4 e fazer a validação física de impressão.
