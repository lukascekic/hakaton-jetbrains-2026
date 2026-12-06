// Right chip "is": the check smart-casts a to Cat; a dog skips the branch.
open class Animal
class Cat : Animal() { fun meow() = println("meow") }
class Dog : Animal()

fun speak(a: Animal) {
    if (a is Cat) a.meow()
}

fun main() {
    speak(Cat())
    speak(Dog())
}
