# AeM-Text

Legendas com IA para After Effects, feitas para edit e música. A IA roda no seu computador, sem chave de API.

> **Versão de teste.** O painel e o script foram testados com um After Effects simulado, ainda não no After de verdade. Achou erro? Abra uma issue com um print.

<p align="center"><img src="docs/previa.gif" width="480" alt="Prévia das animações Karaokê, Palavra surge e Uma palavra"></p>

| Texto | Estilo | Revisar |
|:---:|:---:|:---:|
| <img src="docs/painel-texto.png" width="260" alt="Aba Texto com a letra colada"> | <img src="docs/painel-estilo.png" width="260" alt="Aba Estilo com as animações"> | <img src="docs/painel-revisar.png" width="260" alt="Aba Revisar com texto e tempo de cada legenda"> |

<sub>Imagens do painel aberto no navegador. A prévia é uma aproximação do resultado no After.</sub>

## O que faz

- **Auto-legenda** a camada de áudio ou vídeo selecionada
- **Encaixa a sua letra no áudio** (em português) ou escreve sozinha
- **Isola a voz** e evita legenda em trecho sem canto
- **8 animações:** Limpo, Pop, Karaokê, Palavra surge, Uma palavra, Máquina, Glitch e Tremor
- **Sua própria animação:** uma camada de texto animada ou um arquivo `.ffx`
- Destaque com `*palavra*`, segunda linha de tradução (escrita por você), área segura para Reels e pulso na batida
- Edita texto e tempo no painel e ressincroniza só as frases marcadas
- Exporta **SRT, VTT e ASS**

## Requisitos

- Windows
- After Effects 2020 ou mais novo
- [Python](https://www.python.org/downloads/) 3.10 a 3.13 (recomendado: 3.12)
- Internet na instalação e no primeiro uso de modelos extras

## Instalação

1. Baixe em **Code > Download ZIP** (ou `git clone`) e extraia.
2. Feche o After Effects e rode o `INSTALAR.bat`.
3. Abra o After: **Janela > Extensões > AeM-Text**.

O instalador copia a extensão para `%APPDATA%\Adobe\CEP\extensions\AeM-Text`, ativa o `PlayerDebugMode` (permite extensões CEP não assinadas), cria um ambiente Python em `%APPDATA%\AeM-Text` e baixa os modelos. Se o Windows avisar sobre o `.bat`, abra-o no Bloco de Notas para conferir.

## Como usar

1. Selecione **uma** camada de áudio ou vídeo na comp (precomp não funciona).
2. Cole a letra **inteira**, na ordem, uma legenda por linha. Ou deixe vazio.
3. Escolha a animação na aba **Estilo**.
4. Clique em **Legendar camada selecionada**.
5. Ajuste o que precisar na aba **Revisar**.

### Usar a sua animação

1. Anime uma camada de **texto** no After.
2. Selecione a camada e, na aba **Estilo**, clique em **Usar camada selecionada**.
3. Cada legenda sai como uma cópia do modelo, com o texto trocado.

O modelo fica na comp `AeM-Text Modelos` do projeto. Para usar em outro projeto, salve como preset de animação e escolha **Usar arquivo .ffx**.

## Limitações

- A sincronia em música não é perfeita: confira antes de exportar.
- Camadas com `?` no nome tiveram o tempo estimado.
- Colar só um pedaço da letra pode bagunçar os tempos.
- Isolar a voz pode levar vários minutos na primeira vez.

## Estrutura

| Arquivo | O que é |
|---|---|
| `index.html`, `style.css`, `main.js` | Painel |
| `captions.js` | Texto, exportação e montagem das legendas |
| `host.jsx` | Script que roda no After |
| `engine/` | Motor em Python (`transcribe.py` é a entrada) |
| `CSXS/manifest.xml` | Manifesto da extensão |

## Contribuindo

Um branch por tarefa e Pull Request para a `main`. Não suba modelos, vídeos, músicas, letras nem chaves.

## Créditos

- NeMo FastConformer PT (NVIDIA): português
- Kim Vocal 2 (comunidade UVR): separação de voz
- Whisper, via faster-whisper: outros idiomas

Os modelos têm licenças próprias. Confira cada uma antes de uso comercial.
