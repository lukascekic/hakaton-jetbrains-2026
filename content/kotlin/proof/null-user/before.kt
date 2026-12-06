// Enemy "null user": the user may be missing, and the code reads its name anyway.
class User(val name: String)

fun findUser(id: Int): User? = if (id == 1) User("Ana") else null

fun main() {
    val user = findUser(2)
    println(user!!.name)
}
