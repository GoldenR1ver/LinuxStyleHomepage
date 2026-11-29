Cows
====

这个目录里的每一份 `*.cow` 都是一头牛。`cowsay -l` 会把它们列出来，
`cowsay -f tux` 就是那头企鹅。

画法
----

整个文件就是 ASCII 画，`cowsay` 会替换三种标记：

  $eyes       眼睛。默认 oo，`cowsay -e "^^"` 改
  $tongue     舌头。默认空两格，`cowsay -T "U "` 改
  $thoughts   把气泡牵到头上的一道斜线。`cowthink` 会把它换成 o

`#` 开头的行是注释，不会画出来。

加一头牛
--------

在这个目录放一份 `my-cow.cow`，`cowsay -l` 立刻能看到，`cowsay -f my-cow`
就能用。不用改代码，也不用重新构建——它只是一份文本。

牛说的话来自哪里
----------------

  cowsay 你好              参数就是要说的话
  fortune | cowsay         管道送进来
  cat quote.txt | cowthink 读一个文件，然后想一想
