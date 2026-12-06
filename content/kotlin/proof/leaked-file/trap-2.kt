// Trap ".apply": runs the block and returns the reader, still open.
import java.io.File
import java.io.IOException
import java.io.Reader

fun Reader.isOpen(): Boolean = try {
    ready()
    true
} catch (e: IOException) {
    false
}

fun tempFile(): File {
    val file = File.createTempFile("proof", ".txt")
    file.writeText("kotlin")
    file.deleteOnExit()
    return file
}

fun main() {
    val reader = tempFile().reader()
    var c = 0
    reader.apply { c = read() }
    println("${c.toChar()} open=${reader.isOpen()}")
}
